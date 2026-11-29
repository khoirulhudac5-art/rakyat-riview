// Build-only cache busting: the same source-derived version covers HTML and
// every transitive browser import. Server copies are never rewritten.
import {init,parse} from 'es-module-lexer';
await init;
export function versionReference(ref,version){
 if(/^(?:[a-z]+:|\/\/|#)/i.test(ref)||!/^\.?\.?\//.test(ref)||!(/\.(?:m?js|css)(?:[?#]|$)/.test(ref)))return ref;
 const [base,fragment]=ref.split('#'),at=base.indexOf('?'),pathname=at<0?base:base.slice(0,at);
 const params=new URLSearchParams(at<0?'':base.slice(at+1));params.set('v',version);
 return pathname+'?'+params.toString()+(fragment===undefined?'':'#'+fragment);
}
export function versionPublicBytes(file,bytes,version){
 if(!/\.(?:html|m?js)$/.test(file))return bytes;
 let text=bytes.toString('utf8');
 if(file.endsWith('.html'))text=text.replace(/((?:src|href)=["'])([^"']+)(["'])/g,(_,a,ref,b)=>a+versionReference(ref,version)+b);
 else if(/\.m?js$/.test(file)){
  const [imports]=parse(text,file);for(const item of [...imports].reverse()){
   if(!item.specifier||item.type==='import-meta')continue;
   const ref=versionReference(item.specifier,version);if(ref===item.specifier)continue;
   text=text.slice(0,item.start)+(item.type==='dynamic'?JSON.stringify(ref):ref)+text.slice(item.end);
  }
 }
 return Buffer.from(text);
}
