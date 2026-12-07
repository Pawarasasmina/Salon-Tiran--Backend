import {afterEach,describe,expect,it,vi} from 'vitest';
import mongoose from 'mongoose';
import {Appointment,Staff} from '../models/index.js';
import {BookingConflict,createReservedAppointment} from './appointment-store.js';
const input={idempotencyKey:'booking-test-key',staffId:'507f191e810c19729de860ea',staffName:'Stylist',startAt:new Date('2027-01-01T09:00:00Z'),endAt:new Date('2027-01-01T10:00:00Z')};
describe('atomic appointment reservations',()=>{
 afterEach(()=>vi.restoreAllMocks());
 const setup=(existing:any=null,conflict:any=null)=>{const session={transaction:'test'};vi.spyOn(mongoose.connection,'transaction').mockImplementation(((operation:any)=>operation(session)) as any);const lock=vi.spyOn(Staff,'findOneAndUpdate').mockResolvedValue({_id:input.staffId} as any);vi.spyOn(Appointment,'findOne').mockReturnValue({session:async()=>existing} as any);const overlap=vi.spyOn(Appointment,'exists').mockReturnValue({session:async()=>conflict} as any);const create=vi.spyOn(Appointment,'create').mockResolvedValue([{...input,_id:'created'}] as any);return {session,lock,overlap,create}};
 it('locks staff and writes the reservation in the same transaction',async()=>{const {session,lock,create}=setup();await createReservedAppointment(input);expect(lock).toHaveBeenCalledWith({_id:input.staffId,active:true},{$inc:{bookingRevision:1}},{session,new:true});expect(create).toHaveBeenCalledWith([input],{session})});
 it('rejects overlaps before inserting a booking',async()=>{const {create}=setup(null,{_id:'conflicting-booking'});await expect(createReservedAppointment(input)).rejects.toBeInstanceOf(BookingConflict);expect(create).not.toHaveBeenCalled()});
 it('returns the original reservation for a retried request',async()=>{const existing={_id:'existing',...input},{overlap,create}=setup(existing);expect(await createReservedAppointment(input)).toBe(existing);expect(overlap).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled()});
 it('does not insert when the team member is unavailable',async()=>{const {lock,create}=setup();lock.mockResolvedValue(null);await expect(createReservedAppointment(input)).rejects.toThrow('no longer available');expect(create).not.toHaveBeenCalled()});
});
