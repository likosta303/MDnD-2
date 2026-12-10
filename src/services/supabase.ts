import {createClient} from '@supabase/supabase-js';
export const supabase=createClient('https://pggxwcuhsfcracavyvid.supabase.co','sb_publishable_Kq3JNtJ7itENHcac-E6gsA_J7-9E5yJ');
let pending:Promise<void>|undefined;
export function connectGuest():Promise<void>{return pending ??= (async()=>{const {data,error}=await supabase.auth.getSession();if(error)throw error;if(!data.session){const result=await supabase.auth.signInAnonymously();if(result.error)throw result.error;}})().catch(e=>{pending=undefined;throw e;});}
