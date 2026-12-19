/**
 * Phonetic spellings for North Indian place names so browser speech synthesis
 * stops mangling them ("kehsehlee" for Kasauli, "January Marg" for Jan Marg).
 * Replacement is plain-text only; it never changes the displayed HUD copy.
 */
const PLACE_PRONUNCIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bJan Marg\b/gi, 'Jaan Marg'],
  [/\bMadhya Marg\b/gi, 'Mudh-ya Marg'],
  [/\bDakshin Marg\b/gi, 'Duk-shin Marg'],
  [/\bKasauli\b/gi, 'Kuh-sow-lee'],
  [/\bChandigarh\b/gi, 'Chun-di-garh'],
  [/\bPanchkula\b/gi, 'Punch-koo-la'],
  [/\bZirakpur\b/gi, 'Zee-rak-poor'],
  [/\bPinjore\b/gi, 'Pin-jore'],
  [/\bParwanoo\b/gi, 'Par-wah-noo'],
  [/\bDharampur\b/gi, 'Dha-ram-poor'],
  [/\bKumarhatti\b/gi, 'Koo-mar-hut-tee'],
  [/\bNarkanda\b/gi, 'Nar-kun-da'],
  [/\bSolan\b/gi, 'So-laan'],
  [/\bShimla\b/gi, 'Shim-la'],
  [/\bSaha\b/gi, 'Sah-ha'],
  [/\bKalka\b/gi, 'Kul-ka'],
  [/\bAmbala\b/gi, 'Um-baa-la'],
  [/\bGurugram\b/gi, 'Gur-uh-gram'],
  [/\bHaryana\b/gi, 'Huh-ree-yaa-na'],
  [/\bHimachal\b/gi, 'Hee-maa-chul'],
  [/\bMussoorie\b/gi, 'Muh-soo-ree'],
  [/\bRishikesh\b/gi, 'Ri-shi-kesh'],
  [/\bNainital\b/gi, 'Nigh-nee-taal'],
  [/\bAmritsar\b/gi, 'Um-rit-sir'],
  [/\bManali\b/gi, 'Muh-naa-lee'],
  [/\bLeh\b/gi, 'Lay'],
];

export function toSpokenPlaceNames(text: string): string {
  let out = text;
  for (const [pattern, spoken] of PLACE_PRONUNCIATIONS) {
    out = out.replace(pattern, spoken);
  }
  return out;
}
