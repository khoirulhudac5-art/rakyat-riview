// Modern secret keys identify the backend via apikey; they are not bearer JWTs.
export function serverApiHeaders(key,extra={}){
 if(typeof key!=='string'||!key)throw Object.assign(Error('Server key unavailable'),{status:503});
 if(key.startsWith('sb_secret_'))return{apikey:key,...extra};
 let role;try{role=JSON.parse(Buffer.from(key.split('.')[1],'base64url')).role;}catch{}
 if(role!=='service_role')throw Object.assign(Error('Server key is not privileged'),{status:503});
 return{apikey:key,Authorization:'Bearer '+key,...extra};
}
