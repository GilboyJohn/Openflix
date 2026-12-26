import {names} from './providers.mjs';

// Accept plain text only. A metadata provider may not inject links, markup,
// direction overrides or unbounded strings into the private catalog.
export function synopsisText(input){
  if(typeof input!=='string'||input.length>10000||/[<>]|(?:https?:|www\.|javascript:|data:|\/\/)/i.test(input))return '';
  const text=input.normalize('NFC').replace(/[\p{Cc}\p{Bidi_Control}]/gu,' ').replace(/\s+/gu,' ').trim();
  if(!text||/^(?:n\/a|none|null|tbd|unknown|no (?:description|overview|synopsis|plot)(?: (?:available|provided))?)[.!?]?$/i.test(text))return '';
  if(/^(?:plot|description|overview|synopsis) (?:is )?(?:unknown|unavailable|not available|tbd)[.!?]?$/i.test(text))return '';
  if(text.length<=900)return text;
  const sample=text.slice(0,900),end=sample.lastIndexOf('. ');
  if(end>420)return sample.slice(0,end+1);
  return sample.slice(0,sample.lastIndexOf(' ')>420?sample.lastIndexOf(' '):896).trimEnd().toWellFormed()+'…';
}

// Base provider metadata mostly identifies a work ("1998 comedy film by…").
// Use only useful factual tags from those labels, never present them as plots.
const genres=['animated','action','adventure','comedy','crime','documentary','drama','fantasy','horror',
  'musical','mystery','reality','romance','science fiction','thriller','western'];
function facts(item,source){
  const {title,kind}=item;
  const year=String(item.year||source?.year||'');
  const date=/^(?:18|19|20)\d\d$/.test(year)?year:'';
  const type=kind==='series'?'series':'movie';
  const label=synopsisText(source?.description).toLowerCase().split(/\b(?:directed|created|written|by|starring)\b/)[0];
  const words=label.split(/[^\p{L}]+/u);
  const genre=synopsisText(item.genre).split(/[,/]/)[0].trim().toLowerCase()||
    genres.filter(g=>words.includes(g)||g==='science fiction'&&label.includes(g)).slice(0,2).join(' ');
  const tags=[date,genre,type].filter(Boolean).join(' ');
  const article=/^[aeiou]|^18/i.test(tags)?'an':'a';
  const count=item.episodes?.length;
  const seasons=count&&new Set(item.episodes.map(e=>e.season).filter(n=>Number.isInteger(n)&&n>0)).size;
  if(count)return title+' has '+count+' episode'+(count===1?'':'s')+
    (seasons>1?' across '+seasons+' seasons':'')+' in the library.';
  if(Number.isInteger(item.minutes)&&item.minutes>0)
    return title+' is '+article+' '+tags+' that runs for '+item.minutes+' minute'+(item.minutes===1?'':'s')+'.';
  if(!date&&!genre){
    const services=(source?.providers||[]).map(id=>names.get(id)).filter(Boolean);
    if(services.length)return title+' is listed as '+article+' '+type+' in the '+services[0]+' collection.';
  }
  return title+' is '+article+' '+tags+'.';
}

export function describeTitle(item,{source=item,plot,local}={}){
  const supplied=synopsisText(source?.description);
  const prose=supplied.length>=30&&/[.!?。！？]$/.test(supplied)&&
    !/(?:^\d{4} |^(?:tv )?series \d{4}|: with |(?:directed|created|produced) by |(?:film|series|movie) by )/i.test(supplied);
  const description=synopsisText(local?.description)||synopsisText(plot)||(prose?supplied:'');
  return {...item,description:description||facts(item,source),hasSynopsis:!!description};
}
