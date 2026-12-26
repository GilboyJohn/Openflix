// Local vector portraits. No CDN, third-party characters or tracking pixels.
const swatches=[
  ['#59ebce','#073d45'],['#ffb477','#662f44'],['#acd4ff','#22315f'],
  ['#fda7bc','#642145'],['#d4b4ff','#462d72'],['#f2d35d','#584028']
];
const groups=[
  ['Night owls','Fern','Mango','Indigo','Rose','Iris','Pollen'],
  ['Robots','Sprout','Tango','Rover','Flare','Nova','Ray'],
  ['Hill cats','Basil','Toffee','Scout','Berry','Plum','Ginger'],
  ['Stargazers','Reef','Ember','Sky','Bloom','Orbit','Sol']
];
export const collections=groups.map(([title,...names],g)=>[title,names.map((name,i)=>[g*6+i,name])]);
export const starter=collections[0][1][0];
export const portraitNames=new Map(collections.flatMap(([,entries])=>entries));
export const isPortrait=id=>portraitNames.has(id);
export function portraitPath(id){
  if(!isPortrait(id))id=0;
  const [light,dark]=swatches[id%6];
  const head=[
    '<path d="M10 20Q32 33 50 29Q70 33 90 20L86 66Q50 108 14 66Z"/><path fill="#fff" d="M44 60L50 70L56 60Z"/>',
    '<rect x="13" y="29" width="74" height="55" rx="14"/><rect x="48" y="17" width="4" height="16"/><circle cx="50" cy="16" r="6"/>',
    '<path d="M11 57L15 14L36 30Q50 26 64 30L85 14L89 57C91 100 9 100 11 57Z"/>',
    '<circle cx="50" cy="54" r="38"/><rect x="17" y="42" width="66" height="24" rx="12" fill="#060f21"/><path d="M80 9L83 18L92 21L83 24L80 33L77 24L68 21L77 18Z"/>'
  ][Math.floor(id/6)];
  const eyes=[34,66].map(x=>`<circle cx="${x}" cy="51" r="9" fill="white"/><circle cx="${x+id%3-1}" cy="52" r="5"/>`).join('');
  const smile=id%2?'M40 70 Q50 80 60 70':'M43 71 L57 71';
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="${dark}"><rect width="100" height="100" fill="${light}"/>${head}${eyes}<path d="${smile}" stroke="${light}" fill="none" stroke-width="3" stroke-linecap="round"/></svg>`;
  return 'data:image/svg+xml,'+encodeURIComponent(svg);
}
