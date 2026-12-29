/** Speech services spell the name many ways ("Sekani", "Sakani", "Seh Connie"), so this matches how it sounds. */
const WAKE = /\b(?:hi|hey|hello|ok|okay)[\s,.!]+s[eaiu]h?[\s-]?(?:k|c|ck|kh)[aou]n+(?:i|y|ie|ee|e|ey)\b/i;

export const heardWakePhrase = (text: string) => WAKE.test(text);
