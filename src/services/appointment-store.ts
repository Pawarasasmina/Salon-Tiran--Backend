import {syncAppointmentLoyalty} from './loyalty.js';
import mongoose from 'mongoose';
import {Appointment,Staff} from '../models/index.js';
import {reservingStatuses,assertBookable} from '../domain/booking.js';
export class BookingConflict extends Error{constructor(message='That time has just been booked. Choose another slot.'){super(message)}}
// Updating the staff record serializes reservations across API instances. MongoDB
// retries a competing transaction before we check the overlap again.
export async function createReservedAppointment(input:any){
 try{return await mongoose.connection.transaction(async session=>{
  const member=await Staff.findOneAndUpdate({_id:input.staffId,active:true},{$inc:{bookingRevision:1}},{session,new:true});
  if(!member)throw new BookingConflict('This team member is no longer available.');
  const existing=await Appointment.findOne({idempotencyKey:input.idempotencyKey}).session(session);if(existing)return existing;
  const conflict=await Appointment.exists({$or:[{staffId:input.staffId},{staffName:input.staffName}],status:{$in:reservingStatuses},startAt:{$lt:input.endAt},endAt:{$gt:input.startAt}}).session(session);
  if(conflict)throw new BookingConflict();
  const [item]=await Appointment.create([input],{session});return item!;
 })}catch(error:any){if(error?.code===11000){const existing=await Appointment.findOne({idempotencyKey:input.idempotencyKey});if(existing)return existing}throw error}
}
export async function changeAppointmentStatus(id:string,status:string){return mongoose.connection.transaction(async session=>{
 const item=await Appointment.findById(id).session(session);if(!item)return null;
 if(reservingStatuses.includes(status as any)){
  const staff=await Staff.findOneAndUpdate(item.staffId?{_id:item.staffId}:{displayName:item.staffName},{$inc:{bookingRevision:1}},{session,new:true});
  if(!staff)throw new BookingConflict('This team member is no longer available.');
  if(!reservingStatuses.includes(item.status as any))assertBookable(item.startAt,item.endAt);
  const conflict=await Appointment.exists({_id:{$ne:item._id},$or:[{staffId:staff._id},{staffName:item.staffName}],status:{$in:reservingStatuses},startAt:{$lt:item.endAt},endAt:{$gt:item.startAt}}).session(session);
  if(conflict)throw new BookingConflict();
 }
 await syncAppointmentLoyalty(item,status,session);
 item.status=status;item.statusHistory.push({status} as any);await item.save({session});return item.toObject();
})}

export async function deleteAppointmentWithLoyalty(id:string){return mongoose.connection.transaction(async session=>{const item=await Appointment.findById(id).session(session);if(!item)return null;await syncAppointmentLoyalty(item,'deleted',session);await item.deleteOne({session});return item.toObject()})}
