import {z} from 'zod';
export const guestContact=z.object({name:z.string().trim().min(2).max(100),phone:z.string().trim().min(7).max(30).refine(value=>/^\+?[\d\s().-]+$/.test(value)&&value.replace(/\D/g,'').length>=7,'Enter a valid phone number.')});
export function sameBookingIdentity(appointment:{customerId?:unknown;guest?:{name?:string|null;phone?:string|null}|null},customerId:string|undefined,guest:{name:string;phone:string}){
 if(customerId)return String(appointment.customerId??'')===customerId;
 return !appointment.customerId&&appointment.guest?.name===guest.name&&appointment.guest?.phone===guest.phone;
}
