// Typeface-independent mail lockup. These shapes share the in-app Openflix design.
export const wordmark=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 505 96" width="171" height="33" role="img" aria-label="Openflix">
  <g fill="#59ebce">
    <path d="M76 12.78A45 45 0 0 0 12.78 76L24.5 64.28A28.6 28.6 0 0 1 64.28 24.5Z"/>
    <path d="M20 83.22A45 45 0 0 0 83.22 20L71.5 31.72A28.6 28.6 0 0 1 31.72 71.5Z"/>
    <path d="M39 33Q39 29.7 42 31.45L68 46.3Q71 48 68 49.7L42 64.55Q39 66.3 39 63Z"/>
  </g>
  <path transform="translate(110 19)" fill="#f7fbfd" fill-rule="evenodd" d="M0 29C0 11 11 0 29 0S58 11 58 29C58 47 47 58 29 58S0 47 0 29ZM14 29C14 40 19 46 29 46S44 40 44 29C44 18 39 12 29 12S14 18 14 29ZM65 1H88C102 1 110 8 110 21S102 41 88 41H79V57H65ZM79 13V29H88C93 29 96 26 96 21S93 13 88 13ZM116 1H157V13H130V23H154V35H130V45H158V57H116ZM165 57V1H178L202 33V1H216V57H203L179 25V57ZM225 1H266V13H239V24H263V36H239V57H225ZM272 1H286V45H311V57H272ZM317 1H331V57H317ZM336 1H352L363 18L374 1H390L371.5 28.5L391 57H374L363 39L351.5 57H335L354.5 28.5Z"/>
</svg>`;

// Email clients that strip SVGs can still show the complete name.
export const emailWordmark='<span style="font:900 24px/1.2 Arial,sans-serif;letter-spacing:-1px;color:#59ebce">OPENFLIX</span>';
