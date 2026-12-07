import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import mongoose from 'mongoose';
import type {Server} from 'node:http';
import {app} from '../app.js';
import {AdminState,Appointment,BusinessSettings,Customer,CustomerSession,GoogleCalendarConnection,NotificationLog,Service,ServiceAudience,ServiceCategory,Staff} from '../models/index.js';
import * as reservations from '../services/appointment-store.js';
import * as realtime from '../realtime.js';
import {guestContact,sameBookingIdentity} from './guest-booking.js';

describe('guest booking contact validation',()=>{
 it('requires a name and genuine phone digits',()=>{expect(guestContact.safeParse({name:'   ',phone:'0771234567'}).success).toBe(false);expect(guestContact.safeParse({name:'Guest Visitor',phone:'abcdefghi'}).success).toBe(false);expect(guestContact.safeParse({name:'Guest Visitor',phone:'123'}).success).toBe(false);expect(guestContact.parse({name:' Guest Visitor ',phone:' +94 77 123 4567 '}).name).toBe('Guest Visitor')});
 it('does not reveal an account booking to a guest with matching contact details',()=>{expect(sameBookingIdentity({customerId:'private-account',guest:{name:'Guest Visitor',phone:'0771234567'}},undefined,{name:'Guest Visitor',phone:'0771234567'})).toBe(false)})
});

describe('public guest and signed-in booking routes',()=>{
 let server:Server,origin:string,conflict=false;const records=new Map<string,any>();
 const serviceId='507f191e810c19729de860ea',staffId='507f191e810c19729de860eb',customerId='507f191e810c19729de860ec',categoryId='507f191e810c19729de860ed',audienceId='507f191e810c19729de860ee';
 const customer={_id:customerId,fullName:'Signed Client',phone:'0775551234',email:'client@example.com',active:true};
 const member={_id:staffId,displayName:'Stylist',offeredServices:[serviceId],active:true,availability:{'2030-06-17':{available:true,start:'09:00',end:'18:00'}}};
 const service={_id:serviceId,name:'Precision Cut',category:'Hair',categoryId,active:true,price:3000,durationMinutes:45,bufferMinutes:0,staffIds:[staffId]};
 const payload=(idempotencyKey:string)=>({idempotencyKey,serviceId,staffId,startAt:'2030-06-17T10:00:00+05:30',guest:{name:'Guest Visitor',phone:'0735556789'}});
 beforeAll(async()=>{
  vi.spyOn(mongoose.connection,'readyState','get').mockReturnValue(1);
  vi.spyOn(AdminState,'exists').mockResolvedValue({_id:'initialised'} as any);
  vi.spyOn(ServiceAudience,'find').mockReturnValue({sort:()=>({lean:async()=>[{_id:audienceId,name:'Gents',active:true}]})} as any);
  vi.spyOn(ServiceCategory,'find').mockReturnValue({sort:()=>({lean:async()=>[{_id:categoryId,audienceId,name:'Hair',active:true}]})} as any);
  vi.spyOn(Service,'find').mockReturnValue({sort:()=>({lean:async()=>[service]})} as any);
  vi.spyOn(Service,'findOne').mockReturnValue({lean:async()=>service} as any);
  vi.spyOn(Staff,'countDocuments').mockResolvedValue(1);
  vi.spyOn(Staff,'find').mockReturnValue({sort:()=>({lean:async()=>[member]})} as any);
  vi.spyOn(Staff,'findOne').mockReturnValue({lean:async()=>member} as any);
  vi.spyOn(Appointment,'find').mockReturnValue({lean:async()=>[]} as any);
  vi.spyOn(Appointment,'findOne').mockImplementation(((query:any)=>({lean:async()=>records.get(query.idempotencyKey)??null})) as any);
  vi.spyOn(Appointment,'exists').mockImplementation((async()=>conflict?{_id:'conflict'}:null) as any);
  vi.spyOn(CustomerSession,'findOne').mockReturnValue({lean:async()=>({customerId})} as any);
  vi.spyOn(Customer,'findOne').mockReturnValue({lean:async()=>customer} as any);
  vi.spyOn(Customer,'updateOne').mockResolvedValue({modifiedCount:1} as any);
  vi.spyOn(Customer,'findByIdAndUpdate').mockImplementation((async(_id:any,update:any)=>({...customer,...update.$set})) as any);
  vi.spyOn(BusinessSettings,'findOne').mockReturnValue({lean:async()=>({bookingSettings:{approval:'manual'}})} as any);
  vi.spyOn(GoogleCalendarConnection,'findOne').mockReturnValue({lean:async()=>null} as any);
  vi.spyOn(NotificationLog,'create').mockResolvedValue({} as any);
  vi.spyOn(realtime,'publishAppointment').mockResolvedValue(undefined);
  vi.spyOn(reservations,'createReservedAppointment').mockImplementation(async(input:any)=>{const item={...input,_id:new mongoose.Types.ObjectId()};records.set(input.idempotencyKey,item);return {...item,toObject:()=>item} as any});
  server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));origin=`http://127.0.0.1:${(server.address() as {port:number}).port}/api`;
 });
 afterAll(async()=>{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));vi.restoreAllMocks()});
 const book=(body:unknown,signed=false)=>fetch(origin+'/appointments',{method:'POST',headers:{'Content-Type':'application/json',...(signed?{Cookie:'stw_session=test-session'}:{})},body:JSON.stringify(body)});
 it('exposes booking choices without signing in',async()=>{const response=await fetch(origin+'/booking/catalog');expect(response.status).toBe(200);const body=await response.json();expect(body.data.services[0].name).toBe('Precision Cut');expect(body.data.staff[0].name).toBe('Stylist')});
 it('exposes only available times without signing in',async()=>{const response=await fetch(origin+`/booking/availability?serviceId=${serviceId}&staffId=${staffId}&date=2030-06-17`);expect(response.status).toBe(200);expect((await response.json()).data).toContain('10:00')});
 it('rejects a guest booking without contact details',async()=>{const {guest,...input}=payload('missing-contact-123');expect((await book(input)).status).toBe(400)});
 it('rejects blank names and invalid telephone numbers',async()=>{expect((await book({...payload('invalid-contact-123'),guest:{name:'  ',phone:'no-phone'}})).status).toBe(400)});
 it('stores guest details for the dashboard without assigning an account',async()=>{const input={...payload('guest-booking-123'),customerId,status:'confirmed',guest:{name:'Guest Visitor',phone:'0735556789',email:'not-requested@example.com'}};const response=await book(input),body=await response.json();expect(response.status).toBe(201);expect(body.data.customer).toBe('Guest Visitor');expect(body.data.phone).toBe('0735556789');expect(body.data.customerId).toBeUndefined();expect(body.data.status).toBe('Pending');expect(body.data.source).toBe('Web');expect(records.get(input.idempotencyKey).guest.email).toBeUndefined();expect(realtime.publishAppointment).toHaveBeenCalledWith(expect.objectContaining({customer:'Guest Visitor',phone:'0735556789'}))});
 it('returns the same guest booking when safely retried',async()=>{const response=await book(payload('guest-booking-123'));expect(response.status).toBe(200);expect((await response.json()).idempotent).toBe(true)});
 it('does not expose guest details when another request reuses its key',async()=>{const response=await book({...payload('guest-booking-123'),guest:{name:'Other Visitor',phone:'0711111111'}});expect(response.status).toBe(409);expect((await response.json()).data).toBeUndefined()});
 it('links a signed-in booking to the session account',async()=>{const {guest,...input}=payload('signed-booking-123');const response=await book(input,true),body=await response.json();expect(response.status).toBe(201);expect(body.data.customerId).toBe(customerId);expect(body.data.customer).toBe('Signed Client');expect(body.data.phone).toBe(customer.phone)});
 it('does not expose signed-in booking details to a matching guest',async()=>{const response=await book({...payload('signed-booking-123'),guest:{name:customer.fullName,phone:customer.phone}});expect(response.status).toBe(409)});
 it('keeps overlap checks enabled for guest bookings',async()=>{conflict=true;expect((await book(payload('conflicting-guest-123'))).status).toBe(409);conflict=false});
 it('requires phone details for an incomplete Google profile',async()=>{const previous=customer.phone;customer.phone='';try{const {guest,...input}=payload('google-missing-phone-123');expect((await book(input,true)).status).toBe(400)}finally{customer.phone=previous}});
 it('saves a missing Google profile phone supplied while booking',async()=>{const previous=customer.phone;customer.phone='';try{const response=await book(payload('google-saves-phone-123'),true);expect(response.status).toBe(201);expect(Customer.updateOne).toHaveBeenCalledWith({_id:customerId},{$set:{phone:'0735556789'}})}finally{customer.phone=previous}});
 it('lets Google clients complete just their phone without requiring an address',async()=>{const response=await fetch(origin+'/auth/me',{method:'PATCH',headers:{'Content-Type':'application/json',Cookie:'stw_session=test-session'},body:JSON.stringify({phone:'+94 77 123 4567'})});expect(response.status).toBe(200);expect((await response.json()).data.phone).toBe('+94 77 123 4567')});
 it('rejects blank or invalid profile phone updates',async()=>{for(const phone of ['', 'not-a-number']){const response=await fetch(origin+'/auth/me',{method:'PATCH',headers:{'Content-Type':'application/json',Cookie:'stw_session=test-session'},body:JSON.stringify({phone})});expect(response.status).toBe(400)}});
 it('keeps account history and admin appointments private',async()=>{expect((await fetch(origin+'/account/appointments')).status).toBe(401);expect((await fetch(origin+'/appointments')).status).toBe(401)});
});
