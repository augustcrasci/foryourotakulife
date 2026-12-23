import {normalizePageUrl,pageMemoryKey} from './navigation.js';
const prefix='otaku-page-memory-v1:';
export function createPageMemory({origin,persistent=()=>localStorage,session=()=>sessionStorage}) {
  function enabled(){try{return persistent().getItem('otaku-filter-memory')!=='off';}catch{return true;}}
  function valid(value,url) {
    if(!value||typeof value.url!=='string'||value.url.length>8192)return null;
    try{const previous=normalizePageUrl(value.url,origin);if(previous.origin!==origin||pageMemoryKey(previous)!==pageMemoryKey(url,origin))return null;return {url:previous.pathname+previous.search,scroll:Number.isFinite(value.scroll)?Math.max(0,value.scroll):0};}catch{return null;}
  }
  function write(url,value){try{persistent().setItem(prefix+pageMemoryKey(url,origin),JSON.stringify(value));}catch{}try{session().setItem(pageMemoryKey(url,origin),JSON.stringify(value));}catch{}}
  return {
    read(url){
      if(!enabled())return null;
      for(const [getStore,key,migrate] of [[persistent,prefix+pageMemoryKey(url,origin),false],[session,pageMemoryKey(url,origin),true]]){
        try{const value=valid(JSON.parse(getStore().getItem(key)||'null'),url);if(value){if(migrate)write(url,value);return value;}}catch{}
      }
      return null;
    },
    save(url,scroll=0){if(!enabled())return;const target=normalizePageUrl(url,origin),value=valid({url:target.href,scroll},target);if(value)write(target,value);}
  };
}
