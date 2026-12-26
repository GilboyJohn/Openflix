import { openStore, defaultHome, DEVICE_LIMIT } from './lib/store.mjs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setFolder, folders, scanFolders } from './lib/folders.mjs';
import { preferences } from './lib/preferences.mjs';

const [command,name,argument] = process.argv.slice(2);
function interactive(){
  if(!process.stdout.isTTY||!process.stdin.isTTY)throw Error('Open an interactive terminal to display a one-time PIN.');
}
const store=openStore();
try {
  switch(command) {
    case 'setup':
      interactive();
      console.log('One-time owner PIN (valid for 15 minutes)\n\n  '+store.setup()+
        '\n\nEnter it in your own browser. Keep it private. For guests use node owner.mjs invite "Household name".');
      break;
    case 'requests':
      console.table(preferences(store).queue());
      break;
    case 'add-folder':
    case 'remove-folder':
    case 'folders': {
      if(command!=='folders')await setFolder(defaultHome,name,command==='add-folder');
      const paths=await folders(defaultHome);
      console.log('Media folders',paths);
      const {counts}=await scanFolders(defaultHome);
      console.table([counts]);
      console.log('The server rescans every minute. Reopen the library to see changes.');
      break;
    }
    case 'prompt': {
      interactive();
      const terminal=createInterface({input:process.stdin,output:process.stdout});
      try {
        console.log(`Openflix device access\nEach household can link up to ${DEVICE_LIMIT} devices.\nUse the same household name to share profiles across your devices.\nGive other households different names.`);
        const label=(await terminal.question('Guest household name ')).trim();
        console.log('\nOne-time PIN for '+label+' (valid for 15 minutes)\n\n  '+store.invite(label)+'\n');
        console.log('Close this window once you have shared the PIN privately.');
      } finally {terminal.close();}
      break;
    }
    case 'invite':
      interactive();
      console.log('One-time PIN for this household (valid 15 minutes)\n'+store.invite(name));
      break;
    case 'stop':
      if(!store.get("SELECT name FROM sqlite_schema WHERE type='table' AND name='shutdown'"))
        throw Error('Start Openflix before using this command.');
      store.run('INSERT OR IGNORE INTO shutdown VALUES (1)');
      console.log('Stop requested for any running Openflix server using this data directory.');
      break;
    case 'list':
      console.table(store.all(`SELECT h.name, (SELECT count(*) FROM devices WHERE household=h.id) devices,
        (SELECT count(*) FROM profiles WHERE household=h.id) profiles FROM households h`));
      break;
    case 'devices': {
      const devices=store.devices(name);
      console.log(`${devices.length} of ${DEVICE_LIMIT} devices linked. Times are UTC.`);
      console.table(devices);
      break;
    }
    case 'unlink':
      store.unlink(name,argument);
      console.log('Device signed out. Other devices and profiles are unchanged.');
      break;
    case 'revoke':
      store.revoke(name);
      console.log('Signed out all devices and cancelled pending invitations for that household.');
      break;
    case 'erase':
      if (argument!=='--confirm') throw Error('This removes the household and all viewing data. Append --confirm to proceed.');
      store.revoke(name,true);
      console.log('Household erased.');
      break;
    default:
      console.log('node owner.mjs setup | invite "Household name" | list | revoke "Household name" | erase "Household name" --confirm');
      console.log('node owner.mjs devices "Household name" | unlink "Household name" <device-id>');
      console.log('node owner.mjs add-folder "/absolute/path" | remove-folder "/absolute/path" | folders');
      console.log('Private library file',join(defaultHome,'catalog.json'));
  }
} catch(e) {console.error(e.message);process.exitCode=1;}
finally {store.close();}
