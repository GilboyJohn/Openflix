import {modal,el,box,btn} from './ui.js';

export function sourcePanel(api){
  const dialog=modal('Media sources','owner-panel media-sources');
  const live=el('p',{role:'status'});
  const error=el('p',{role:'alert',cls:'error'});
  const summary=el('p',{cls:'source-summary'});
  const scan=btn('Rescan library',()=>run({action:'scan'}),'secondary');
  const content=box('source-folders');
  const help=el('details',{},
    el('summary',{},'Connect another drive or NAS'),
    el('p',{},'Mount the drive on the server. Give Openflix read access to a dedicated folder.'),
    el('p',{},'From the project directory, run this command for each folder, replacing the example path.'),
    el('code',{},'node owner.mjs add-folder "/mnt/nas/Movies"'),
    el('p',{},'Choose Rescan library after connecting a new drive.'));
  dialog.append(box('source-overview',summary,scan),live,error,content,help);
  let pending=false;

  async function run(data,edit){
    if(pending)return;
    pending=true;
    const feedback=edit?.querySelector('[role=alert]')||error;
    const status=edit?.querySelector('[role=status]')||live;
    feedback.textContent=error.textContent=live.textContent='';
    status.textContent=data?.action==='scan'?'Scanning folders…':data?'Saving…':'Checking sources…';
    const controls=[...dialog.querySelectorAll('button:not(.dismiss)'),
      ...(edit?.querySelectorAll('button:not(.dismiss),input')||[])];
    for(const control of controls)control.disabled=true;
    try{
      const {sources}=await api('owner/sources',data);
      if(data)window.dispatchEvent(new Event('openflix:sources'));
      if(!dialog.open)return;
      edit?.close();
      render(sources);
      if(data){
        live.textContent=data.action==='scan'?'Scan complete.':'Library updated.';
        const focus=data.id&&[...content.querySelectorAll('li')].find(row=>row.dataset.source===data.id);
        scan.disabled=false;
        (focus?.querySelector('button')||scan).focus();
      }else status.textContent='';
    }catch(e){
      status.textContent='';
      feedback.textContent=e.message;
    }finally{
      pending=false;
      for(const control of controls)control.disabled=false;
    }
  }

  function edit(source,action){
    if(pending)return;
    const {id,name}=source;
    const remove=action==='remove';
    const title=remove?'Remove source':action==='add'?'Add source':'Rename source';
    const editor=modal(title,'owner-panel media-sources');
    const error=el('p',{role:'alert',cls:'error'});
    const input=el('input',{type:'text',name:'name',required:true,maxlength:60,autocomplete:'off',
      value:name.slice(0,60),enterkeyhint:'done',autofocus:true});
    const cancel=btn('Cancel',()=>editor.close(),'secondary');
    const submit=el('button',{type:'submit',cls:'primary'},remove?'Remove':action==='add'?'Add source':'Save name');
    editor.append(el('form',{method:'post',onsubmit:event=>{
      event.preventDefault();
      run({id,action,...(remove?{}:{name:input.value.trim()})},editor);
    }},
    remove?el('p',{},'Remove “'+name+'” from everyone’s library? Your original files stay on the drive. You can add this source again.'):
      el('label',{},'Source name (required)',input),
    el('p',{role:'status'}),error,box('source-actions',cancel,submit)));
    if(remove)cancel.focus();
    else{input.focus();input.select();}
  }
  function row(source){
    const {id,name,state,files}=source;
    const available=state==='available',disabled=state==='disabled';
    const count=files===1?'1 media file':files+' media files';
    const wording=state==='offline'?'Offline · '+count+' indexed':disabled?'Disabled':count;
    const toggle=disabled?'Enable':'Disable';
    const actions=available?btn('Add '+name,()=>edit(source,'add'),'primary','Add'):
      [btn(toggle+' '+name,()=>run({id,action:disabled?'enable':'disable'}),'secondary',toggle),
        btn('Rename '+name,()=>edit(source,'rename'),'text-link','Rename'),
        btn('Remove '+name,()=>edit(source,'remove'),'text-link','Remove')];
    return el('li',{'data-source':id},box('setting-copy',el('strong',{},name),
      available?null:el('small',{cls:state==='offline'?'source-offline':''},wording)),box('source-actions',actions));
  }
  function render(sources){
    const added=sources.filter(item=>item.state!=='available');
    const available=sources.filter(item=>item.state==='available');
    const active=added.filter(item=>item.state==='enabled').length;
    summary.textContent=added.length?active+' of '+added.length+' connected':'No connected folders';
    content.replaceChildren();
    if(added.length)content.append(el('ul',{'aria-label':'Library sources'},added.map(row)));
    if(available.length)content.append(el('h3',{},'Available folders'),el('ul',{},available.map(row)));
    if(!sources.length)help.open=true;
  }
  run();
  return dialog;
}
