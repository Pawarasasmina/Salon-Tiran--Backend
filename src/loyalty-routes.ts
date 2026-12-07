import {Router,type RequestHandler} from 'express';
import mongoose from 'mongoose';
import {z} from 'zod';
import {LoyaltyCampaign,LoyaltyEntry} from './models/index.js';
import {loyaltySettingsInput,LoyaltyError} from './domain/loyalty.js';
import {customerLoyalty,entryDto,loyaltyCustomers,readLoyaltySettings,redeemReward,saveLoyaltySettings,seasonalBonus} from './services/loyalty.js';
import {publishLoyaltyChange} from './realtime.js';
const objectId=z.string().refine(value=>mongoose.isValidObjectId(value),'Invalid customer');
export function loyaltyRoutes(requireAdmin:RequestHandler,requireCustomer:RequestHandler){const router=Router();
 router.get('/loyalty/status',async(_req,res,next)=>{try{res.set('Cache-Control','no-store');const settings=await readLoyaltySettings();return res.json({data:settings.enabled?settings:{enabled:false}})}catch(error){next(error)}});
 router.get('/account/loyalty',requireCustomer,async(_req,res,next)=>{try{res.set('Cache-Control','no-store');return res.json({data:await customerLoyalty(String(res.locals.customer._id))})}catch(error){next(error)}});
 router.get('/admin/loyalty/settings',requireAdmin,async(_req,res,next)=>{try{res.set('Cache-Control','no-store');return res.json({data:await readLoyaltySettings()})}catch(error){next(error)}});
 router.put('/admin/loyalty/settings',requireAdmin,async(req,res,next)=>{try{const settings=await saveLoyaltySettings(loyaltySettingsInput.parse(req.body));publishLoyaltyChange(settings.enabled);return res.json({data:settings})}catch(error){next(error)}});
 router.get('/admin/loyalty/customers',requireAdmin,async(_req,res,next)=>{try{res.set('Cache-Control','no-store');return res.json({data:await loyaltyCustomers()})}catch(error){next(error)}});
 router.get('/admin/loyalty/history',requireAdmin,async(_req,res,next)=>{try{if(!(await readLoyaltySettings()).enabled)throw new LoyaltyError('LOYALTY_DISABLED','Loyalty is turned off.');const [entries,campaigns]=await Promise.all([LoyaltyEntry.find().populate('customerId','fullName').sort({createdAt:-1}).limit(50).lean(),LoyaltyCampaign.find().sort({createdAt:-1}).limit(20).lean()]);return res.json({data:{entries:entries.map(item=>({...entryDto(item),customer:(item.customerId as any)?.fullName??'Customer'})),campaigns:campaigns.map(item=>({id:String(item._id),name:item.name,points:item.points,recipients:item.customerIds.length,createdAt:item.createdAt}))}})}catch(error){next(error)}});
 router.post('/admin/loyalty/bonuses',requireAdmin,async(req,res,next)=>{try{const input=z.object({requestKey:z.string().min(12).max(120),name:z.string().trim().min(3).max(160),points:z.number().int().min(1).max(1000000),scope:z.enum(['all','selected']),customerIds:z.array(objectId).max(1000).default([])}).refine(item=>item.scope==='all'?item.customerIds.length===0:item.customerIds.length>0,{message:'Choose recipients.'}).parse(req.body);const result=await seasonalBonus(input);publishLoyaltyChange(true);return res.json({data:result})}catch(error){next(error)}});
 router.post('/admin/loyalty/redeem',requireAdmin,async(req,res,next)=>{try{const input=z.object({requestKey:z.string().min(12).max(120),customerId:objectId,note:z.string().trim().max(200).default('')}).parse(req.body);const result=await redeemReward(input);publishLoyaltyChange(true);return res.json({data:result})}catch(error){next(error)}});
 return router;
}
