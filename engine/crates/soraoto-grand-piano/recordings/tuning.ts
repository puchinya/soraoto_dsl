/* Specified tuning of the grand piano, for tests. Pitches are in fractional MIDI notes. */
import {readFileSync} from 'node:fs';
const {string}=JSON.parse(readFileSync(new URL('../grand-piano.json',import.meta.url),'utf8'));

/* The curve is copied from the specification, so that a change of the plugin's data alone is noticed. */
const STRETCH=[[21,-24],[24,-21],[27,-16],[30,-12],[33,-9],[36,-8],[39,-6],[42,-4],[48,0],[60,0],[72,3],[78,5],[84,8],[90,13],[96,21],[102,28],[105,37],[108,46]];

/** Offset of a key's fundamental from equal temperament, in cents. */
function stretchCents(key){
  const i=Math.max(1,STRETCH.findIndex(([k])=>k>=key)),[x0,y0]=STRETCH[i-1],[x1,y1]=STRETCH[i];
  return y0+(y1-y0)*(key-x0)/(x1-x0);
}
/** The key's sounding fundamental, f1. */
export const fundamentalPitch=key=>key+stretchCents(key)/100;
/** Inharmonicity B at the nominal parameter value. */
export function inharmonicity(key){const [a,b,c,d]=string.inharmonicity_law;return Math.exp(a*key+b)+Math.exp(c*key+d);}
