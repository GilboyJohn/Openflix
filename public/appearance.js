import {appearance,saveAppearance,modal,el,box,btn,announce} from './ui.js';

// Per-device preferences only. No server paths, credentials or custom HTML.
export function appearancePanel(){
  const dialog=modal('Appearance','appearance');
  const heading=dialog.getAttribute('aria-labelledby');
  const name=el('input',{id:heading+'-name',name:'name',type:'text',maxlength:24,
    placeholder:'Openflix',autocomplete:'off','aria-describedby':heading+'-hint'});
  name.value=appearance.name;
  const message=el('p',{role:'alert',cls:'error'});
  const form=el('form',{'aria-labelledby':heading,method:'dialog'},
    el('p',{id:heading+'-hint'},'These choices apply to every profile in this browser. Leave the name blank to show Openflix.'),
    el('label',{for:name.id},'Library name'),name);
  function choice(field,label,options){
    const id=heading+'-'+field;
    const select=el('select',{id,name:field},
      options.map(([value,text])=>el('option',{value},text)));
    select.value=appearance[field];
    return box('appearance-choice',el('label',{for:id},label),select);
  }
  const fields=[
    choice('accent','Accent color',[['lagoon','Sea glass'],['sky','Sky blue'],['orchid','Orchid'],['amber','Amber']]),
    choice('density','Title cards',[['compact','Small'],['standard','Standard'],['large','Large']]),
    choice('backdrop','Sign-in background',[['peaks','Mountain lake'],['plain','Solid midnight']]),
    choice('motion','Interface motion',[['system','Follow device'],['reduce','Reduce']]),
    choice('opening','Opening animation',[['show','Once per tab'],['skip','Skip']])
  ];
  function commit(options){
    try{saveAppearance(options);}
    catch{message.textContent='This browser blocked local storage. Allow site data to save your choices.';return;}
    dialog.close();
    announce(options?'Appearance saved on this device.':'Default appearance restored.');
  }
  form.append(...fields,message,box('appearance-actions',
    btn('Restore defaults',()=>commit(null),'secondary'),
    el('button',{type:'submit',cls:'primary'},'Save changes')));
  form.addEventListener('submit',event=>{
    event.preventDefault();
    commit(Object.fromEntries(new FormData(form)));
  });
  dialog.append(form);
  if(matchMedia('(hover: hover)').matches)name.focus({preventScroll:true});
}
