import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import mongoose from 'mongoose';
import type {Server} from 'node:http';
import {app} from '../app.js';
import {AdminCredentials,Customer,CustomerSession,LoyaltyAccount,LoyaltyCampaign,LoyaltyEntry,LoyaltySettings} from '../models/index.js';

describe('loyalty API boundaries and on/off controls',()=>{
 let server:Server,base:string,adminCookie:string;
 let settings={enabled:false,pointsPerThousand:10,rewardPoints:100,rewardName:'Salon treatment'};
 const customerId='507f191e810c19729de860ea',account={customerId,balance:150,earnedPoints:200,visits:4,eligibleSpend:12000,rewardsRedeemed:1};
 beforeAll(async()=>{
  vi.stubEnv('SESSION_SECRET','loyalty-api-tests-only');vi.stubEnv('ADMIN_USERNAME','loyalty-owner');vi.stubEnv('ADMIN_PASSWORD','loyalty-password');
  vi.spyOn(mongoose.connection,'readyState','get').mockReturnValue(1);vi.spyOn(mongoose.connection,'transaction').mockImplementation(((work:any)=>work({test:true})) as any);
  vi.spyOn(AdminCredentials,'findOne').mockReturnValue({lean:async()=>null} as any);
  vi.spyOn(CustomerSession,'findOne').mockReturnValue({lean:async()=>({customerId})} as any);vi.spyOn(Customer,'findOne').mockReturnValue({lean:async()=>({_id:customerId,fullName:'Member',phone:'0771234567',email:'member@example.com',active:true})} as any);
  vi.spyOn(LoyaltySettings,'findOne').mockReturnValue({lean:async()=>({...settings})} as any);
  vi.spyOn(LoyaltySettings,'findOneAndUpdate').mockImplementation((async(query:any,update:any)=>{if(query.enabled===true)return settings.enabled?settings:null;if(update.$set)settings={...settings,...update.$set};return settings}) as any);
  for(const model of [LoyaltySettings,LoyaltyAccount,LoyaltyCampaign,LoyaltyEntry])vi.spyOn(model,'init').mockResolvedValue(model as any);
  vi.spyOn(LoyaltyAccount,'findOne').mockReturnValue({lean:async()=>({...account})} as any);
  vi.spyOn(LoyaltyEntry,'find').mockReturnValue({sort:()=>({limit:()=>({lean:async()=>[]})})} as any);
  vi.spyOn(LoyaltyAccount,'bulkWrite');vi.spyOn(LoyaltyEntry,'create');
  server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${(server.address() as {port:number}).port}/api`;
  const login=await fetch(base+'/admin/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'loyalty-owner',password:'loyalty-password'})});adminCookie=login.headers.get('set-cookie')!.split(';')[0]!;
 });
 afterAll(async()=>{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));vi.restoreAllMocks();vi.unstubAllEnvs()});
 const update=(body:unknown,cookie=adminCookie)=>fetch(base+'/admin/loyalty/settings',{method:'PUT',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
 it('publishes only a disabled flag when off',async()=>{const response=await fetch(base+'/loyalty/status');expect(await response.json()).toEqual({data:{enabled:false}})});
 it('does not allow anonymous or customer users to change the master switch',async()=>{expect((await update({...settings,enabled:true},'')).status).toBe(401);expect((await update({...settings,enabled:true},'stw_session=customer-only')).status).toBe(401)});
 it('keeps customer loyalty balances private',async()=>{expect((await fetch(base+'/account/loyalty')).status).toBe(401)});
 it('blocks bonus awards, redemption and admin points reads when off',async()=>{
  for(const [path,body] of [['bonuses',{requestKey:'api-bonus-test-123',name:'Seasonal bonus',points:50,scope:'all'}],['redeem',{requestKey:'api-redeem-test-123',customerId}]] as const){const response=await fetch(base+'/admin/loyalty/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:adminCookie},body:JSON.stringify(body)});expect(response.status).toBe(409);expect((await response.json()).error.code).toBe('LOYALTY_DISABLED')}
  expect((await fetch(base+'/admin/loyalty/customers',{headers:{Cookie:adminCookie}})).status).toBe(409);expect((await fetch(base+'/admin/loyalty/history',{headers:{Cookie:adminCookie}})).status).toBe(409);expect(LoyaltyAccount.bulkWrite).not.toHaveBeenCalled();expect(LoyaltyEntry.create).not.toHaveBeenCalled();
 });
 it('lets the owner activate and configure the programme',async()=>{const response=await update({...settings,enabled:true,pointsPerThousand:20,rewardPoints:200,rewardName:'Complimentary treatment'});expect(response.status).toBe(200);expect((await response.json()).data).toMatchObject({enabled:true,pointsPerThousand:20,rewardPoints:200});const status=await fetch(base+'/loyalty/status');expect((await status.json()).data.enabled).toBe(true)});
 it('shows the signed-in member points and loyalty visits while enabled',async()=>{const response=await fetch(base+'/account/loyalty',{headers:{Cookie:'stw_session=member'}});expect(response.status).toBe(200);expect((await response.json()).data).toMatchObject({enabled:true,points:150,visits:4,rewardsRedeemed:1,rewardName:'Complimentary treatment'})});
 it('rejects invalid earning and redemption rules',async()=>{expect((await update({...settings,pointsPerThousand:-5})).status).toBe(400);expect((await update({...settings,rewardPoints:0})).status).toBe(400)});
 it('turns everything off without erasing accumulated balances',async()=>{expect((await update({...settings,enabled:false})).status).toBe(200);const response=await fetch(base+'/account/loyalty',{headers:{Cookie:'stw_session=member'}});expect(await response.json()).toEqual({data:{enabled:false}});expect(account.balance).toBe(150);expect(account.visits).toBe(4);expect((await update({...settings,enabled:true})).status).toBe(200);const restored=await fetch(base+'/account/loyalty',{headers:{Cookie:'stw_session=member'}});expect((await restored.json()).data.points).toBe(150)});
});
