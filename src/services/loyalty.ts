import mongoose,{type ClientSession} from 'mongoose';
import {createHash} from 'node:crypto';
import {Customer,LoyaltyAccount,LoyaltyCampaign,LoyaltyEntry,LoyaltySettings} from '../models/index.js';
import {appointmentLoyaltyAction,loyaltyDefaults,LoyaltyError,pointsForSpend} from '../domain/loyalty.js';
export async function readLoyaltySettings(){const item=await LoyaltySettings.findOne({key:'primary'}).lean();return {enabled:item?.enabled??false,pointsPerThousand:item?.pointsPerThousand??10,rewardPoints:item?.rewardPoints??100,rewardName:item?.rewardName??'Salon reward'}}
async function lockEnabled(session:ClientSession){return LoyaltySettings.findOneAndUpdate({key:'primary',enabled:true},{$inc:{revision:1}},{session,new:true})}
export async function syncAppointmentLoyalty(item:any,next:string,session:ClientSession){
 const action=appointmentLoyaltyAction(item,next);if(action==='none')return;
 const settings=await lockEnabled(session);if(!settings)return;
 const customerId=item.loyaltyAwardedCustomerId??item.customerId;
 if(!await Customer.exists({_id:customerId,active:true}).session(session))return;
 const amount=action==='earn'?Number(item.serviceSnapshot?.price??0):Number(item.loyaltyEligibleSpend??0),points=action==='earn'?pointsForSpend(amount,settings.pointsPerThousand):Number(item.loyaltyEarnedPoints??0),direction=action==='reverse'?-1:1;
 const operationKey=`appointment:${item._id}:${item.statusHistory.length}:${next}`;
 await LoyaltyEntry.create([{operationKey,customerId,appointmentId:item._id,kind:direction===1?'earn':'reverse',points:direction*points,reason:direction===1?`Completed appointment ${item.bookingReference}`:`Appointment ${item.bookingReference} changed to ${next}`}],{session});
 await LoyaltyAccount.updateOne({customerId},{$inc:{balance:direction*points,earnedPoints:direction*points,visits:direction,eligibleSpend:direction*amount}},{upsert:true,session});
 item.loyaltyAwardActive=direction===1;item.loyaltyAwardedCustomerId=customerId;item.loyaltyEarnedPoints=points;item.loyaltyEligibleSpend=amount;
}
export const accountDto=(item:any)=>({points:item?.balance??0,earnedPoints:item?.earnedPoints??0,visits:item?.visits??0,eligibleSpend:item?.eligibleSpend??0,rewardsRedeemed:item?.rewardsRedeemed??0});
export const entryDto=(item:any)=>({id:String(item._id),kind:item.kind,points:item.points,reason:item.reason,createdAt:item.createdAt,rewardName:item.rewardName});
export async function customerLoyalty(customerId:string){const settings=await readLoyaltySettings();if(!settings.enabled)return {enabled:false};const [account,entries]=await Promise.all([LoyaltyAccount.findOne({customerId}).lean(),LoyaltyEntry.find({customerId}).sort({createdAt:-1}).limit(20).lean()]);return {...settings,...accountDto(account),memberId:`STW-${customerId.slice(-8).toUpperCase()}`,history:entries.map(entryDto)}}
export async function loyaltyCustomers(){if(!(await readLoyaltySettings()).enabled)throw new LoyaltyError('LOYALTY_DISABLED','Loyalty is turned off.');const [customers,accounts]=await Promise.all([Customer.find({active:true}).select('_id fullName phone email').sort({fullName:1}).lean(),LoyaltyAccount.find().lean()]);const byId=new Map(accounts.map(item=>[String(item.customerId),item]));return customers.map(item=>({id:String(item._id),name:item.fullName,phone:item.phone,email:item.email,...accountDto(byId.get(String(item._id)))}))}
export async function seasonalBonus(input:{requestKey:string;name:string;points:number;scope:'all'|'selected';customerIds:string[]}){
 const fingerprint=createHash('sha256').update(JSON.stringify({...input,customerIds:[...new Set(input.customerIds)].sort()})).digest('hex');
 return mongoose.connection.transaction(async session=>{
  if(!await lockEnabled(session))throw new LoyaltyError('LOYALTY_DISABLED','Turn loyalty on before awarding bonus points.');
  const previous=await LoyaltyCampaign.findOne({requestKey:input.requestKey}).session(session);if(previous){if(previous.fingerprint!==fingerprint)throw new LoyaltyError('REQUEST_CONFLICT','This request has already been used.');return {id:String(previous._id),recipients:previous.customerIds.length,points:previous.points,alreadyApplied:true}}
  const requested=[...new Set(input.customerIds)],customers=await Customer.find({active:true,...(input.scope==='selected'?{_id:{$in:requested}}:{})}).select('_id').session(session).lean();
  if(!customers.length||(input.scope==='selected'&&customers.length!==requested.length))throw new LoyaltyError('INVALID_CUSTOMERS','Select active registered customers.',400);
  const [campaign]=await LoyaltyCampaign.create([{...input,customerIds:customers.map(item=>item._id),fingerprint}],{session});
  await LoyaltyAccount.bulkWrite(customers.map(item=>({updateOne:{filter:{customerId:item._id},update:{$inc:{balance:input.points,earnedPoints:input.points}},upsert:true}})),{session});
  await LoyaltyEntry.insertMany(customers.map(item=>({operationKey:`bonus:${campaign!._id}:${item._id}`,customerId:item._id,campaignId:campaign!._id,kind:'bonus',points:input.points,reason:input.name})),{session});
  return {id:String(campaign!._id),recipients:customers.length,points:input.points,alreadyApplied:false};
 });
}
export async function redeemReward(input:{requestKey:string;customerId:string;note:string}){return mongoose.connection.transaction(async session=>{
 const settings=await lockEnabled(session);if(!settings)throw new LoyaltyError('LOYALTY_DISABLED','Loyalty is turned off.');
 if(!await Customer.exists({_id:input.customerId,active:true}).session(session))throw new LoyaltyError('INVALID_CUSTOMER','Select an active registered customer.',400);
 const key=`redeem:${input.requestKey}`,previous=await LoyaltyEntry.findOne({operationKey:key}).session(session);if(previous){if(String(previous.customerId)!==input.customerId)throw new LoyaltyError('REQUEST_CONFLICT','This request has already been used.');return {rewardName:previous.rewardName,points:-previous.points,alreadyApplied:true}}
 const account=await LoyaltyAccount.findOneAndUpdate({customerId:input.customerId,balance:{$gte:settings.rewardPoints}},{$inc:{balance:-settings.rewardPoints,rewardsRedeemed:1}},{session,new:true});if(!account)throw new LoyaltyError('INSUFFICIENT_POINTS','This customer does not have enough points.');
 await LoyaltyEntry.create([{operationKey:key,customerId:input.customerId,kind:'redeem',points:-settings.rewardPoints,rewardName:settings.rewardName,reason:input.note||`Redeemed: ${settings.rewardName}`}],{session});
 return {rewardName:settings.rewardName,points:settings.rewardPoints,alreadyApplied:false};
})}
export async function saveLoyaltySettings(input:typeof loyaltyDefaults){await Promise.all([LoyaltyAccount.init(),LoyaltyCampaign.init(),LoyaltyEntry.init(),LoyaltySettings.init()]);await LoyaltySettings.findOneAndUpdate({key:'primary'},{$set:input,$inc:{revision:1}},{upsert:true,new:true,runValidators:true});return readLoyaltySettings()}
