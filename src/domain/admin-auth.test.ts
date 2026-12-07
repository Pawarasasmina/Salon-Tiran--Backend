import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import express from 'express';
import mongoose from 'mongoose';
import type {Server} from 'node:http';
import {AdminCredentials} from '../models/index.js';
import router from '../routes.js';
import {credentialsUpdate,hashAdminPassword,verifyAdminPassword} from './admin-auth.js';

describe('admin password validation',()=>{
 it('uses salted hashes and rejects a different password',async()=>{const first=await hashAdminPassword('new-password-123'),second=await hashAdminPassword('new-password-123');expect(first.passwordHash).not.toBe(second.passwordHash);expect(await verifyAdminPassword('new-password-123',first)).toBe(true);expect(await verifyAdminPassword('wrong-password',first)).toBe(false)});
 it('rejects short passwords and blank usernames',()=>{expect(credentialsUpdate.safeParse({currentPassword:'current',username:'   ',newPassword:'long-password'}).success).toBe(false);expect(credentialsUpdate.safeParse({currentPassword:'current',username:'owner',newPassword:'short'}).success).toBe(false)})
});

describe('admin credentials flow',()=>{
 let server:Server,origin:string,record:any=null,cookie:string;
 beforeAll(async()=>{
  vi.stubEnv('SESSION_SECRET','test-session-secret-only');vi.stubEnv('ADMIN_USERNAME','original-owner');vi.stubEnv('ADMIN_PASSWORD','original-password');
  vi.spyOn(mongoose.connection,'readyState','get').mockReturnValue(1);
  vi.spyOn(AdminCredentials,'findOne').mockImplementation(()=>({lean:async()=>record?{...record}:null}) as any);
  vi.spyOn(AdminCredentials,'create').mockImplementation(async(value:any)=>{record={...value,_id:'test-admin'};return record});
  vi.spyOn(AdminCredentials,'findOneAndUpdate').mockImplementation((async(query:any,update:any)=>{if(!record||query.sessionVersion!==record.sessionVersion)return null;const previous={...record};record={...record,...update.$set};return previous}) as any);
  const app=express();app.use(express.json());app.use('/api',router);server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
 });
 afterAll(async()=>{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));vi.restoreAllMocks();vi.unstubAllEnvs()});
 const login=(username:string,password:string)=>fetch(origin+'/api/admin/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
 const update=(body:unknown)=>fetch(origin+'/api/admin/auth/credentials',{method:'PATCH',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
 it('requires an authenticated session',async()=>{expect((await fetch(origin+'/api/admin/auth/credentials',{method:'PATCH',headers:{'Content-Type':'application/json'},body:'{}'})).status).toBe(401)});
 it('accepts the original configured login',async()=>{const response=await login('original-owner','original-password');expect(response.status).toBe(204);cookie=response.headers.get('set-cookie')!.split(';')[0]!});
 it('rejects an incorrect current password without changing credentials',async()=>{expect((await update({username:'new-owner',currentPassword:'wrong',newPassword:'new-password-123'})).status).toBe(403);expect(record).toBeNull()});
 it('saves the new login, revokes the old session, and rejects the original password',async()=>{
  const response=await update({username:'new-owner',currentPassword:'original-password',newPassword:'new-password-123'});expect(response.status).toBe(200);expect(record.passwordHash).not.toBe('new-password-123');expect(response.headers.get('set-cookie')).toContain('Expires=Thu, 01 Jan 1970');
  expect((await fetch(origin+'/api/admin/auth/me',{headers:{Cookie:cookie}})).status).toBe(401);
  expect((await login('original-owner','original-password')).status).toBe(401);expect((await login('new-owner','original-password')).status).toBe(401);
  const fresh=await login('new-owner','new-password-123');expect(fresh.status).toBe(204);cookie=fresh.headers.get('set-cookie')!.split(';')[0]!;
 });
 it('changes just the username while preserving the password',async()=>{const previousHash=record.passwordHash;expect((await update({username:'final-owner',currentPassword:'new-password-123'})).status).toBe(200);expect(record.passwordHash).toBe(previousHash);expect((await login('new-owner','new-password-123')).status).toBe(401);expect((await login('final-owner','new-password-123')).status).toBe(204)});
 it('returns only public account details',async()=>{const response=await login('final-owner','new-password-123'),token=response.headers.get('set-cookie')!.split(';')[0]!;const profile=await fetch(origin+'/api/admin/auth/me',{headers:{Cookie:token}});expect(await profile.json()).toEqual({data:{authenticated:true,username:'final-owner'}})})
});
