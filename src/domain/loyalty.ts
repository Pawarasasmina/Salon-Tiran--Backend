import {z} from 'zod';
export const loyaltyDefaults={enabled:false,pointsPerThousand:10,rewardPoints:100,rewardName:'Salon reward'};
export const loyaltySettingsInput=z.object({enabled:z.boolean(),pointsPerThousand:z.number().int().min(0).max(10000),rewardPoints:z.number().int().min(1).max(1000000),rewardName:z.string().trim().min(2).max(100)});
export function pointsForSpend(amount:number,pointsPerThousand:number){if(!Number.isFinite(amount)||amount<0||!Number.isInteger(pointsPerThousand)||pointsPerThousand<0)return 0;return Math.floor(Math.round(amount*100)*pointsPerThousand/100000)}
export function appointmentLoyaltyAction(item:{customerId?:unknown;status:string;loyaltyAwardActive?:boolean;loyaltyAwardedCustomerId?:unknown;statusHistory?:{status:string}[]},next:string){
 if(item.status===next)return 'none';
 if(next==='completed'){
  if(item.loyaltyAwardActive||!item.customerId)return 'none';
  if(item.loyaltyAwardedCustomerId)return 'restore';
  return item.statusHistory?.some(entry=>entry.status==='completed')?'none':'earn';
 }
 return item.status==='completed'&&item.loyaltyAwardActive?'reverse':'none';
}
export class LoyaltyError extends Error{constructor(public code:string,message:string,public status=409){super(message)}}
