import {timingSafeEqual} from 'node:crypto';
export function adminAuthorized(header,token){
  if(typeof token!=='string'||token.length<32||typeof header!=='string'||!header.startsWith('Bearer '))return false;
  const actual=Buffer.from(header.slice(7)),expected=Buffer.from(token);
  return actual.length===expected.length&&timingSafeEqual(actual,expected);
}
