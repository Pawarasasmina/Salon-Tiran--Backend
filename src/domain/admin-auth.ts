import {createHash,randomBytes,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {z} from 'zod';
const scrypt=promisify(scryptCallback);
export const credentialsUpdate=z.object({currentPassword:z.string().min(1).max(200),username:z.string().trim().min(3).max(100),newPassword:z.string().min(8).max(200).optional()});
export function sameText(a:string,b:string){return timingSafeEqual(createHash('sha256').update(a).digest(),createHash('sha256').update(b).digest())}
export async function hashAdminPassword(password:string){const salt=randomBytes(16).toString('hex'),hash=(await scrypt(password,salt,64) as Buffer).toString('hex');return {passwordSalt:salt,passwordHash:hash}}
export async function verifyAdminPassword(password:string,credentials:{passwordSalt:string;passwordHash:string}){const hash=(await scrypt(password,credentials.passwordSalt,64) as Buffer).toString('hex');return sameText(hash,credentials.passwordHash)}
