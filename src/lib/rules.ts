// Reglas de Vectra Acabados (Pasto) y blindaje de prompts.
// WhatsApp 3021211347 solo va en el rótulo de postproducción, NUNCA dentro del video.

export type Hand = "right_hand" | "left_hand";

export interface Plan {
  characterIdentity: string;
  wardrobe: string;
  location: string;
  lighting: string;
  camera: string;
  props: string[];
  activeProp: string;
  hand: Hand;
  startImagePrompt: string;
  endImagePrompt: string;
  motionPrompt: string;
  negativePrompt: string;
  voiceover: string;
  /** Solo en el modo de opciones: nombre corto y resumen (en español) para elegir la escena. */
  title?: string;
  summary?: string;
}

export const NEGATIVE_BASE =
  "text, letters, numbers, phone number, logo, watermark, extra fingers, extra hands, extra arms, deformed hands, " +
  "duplicated objects, disappearing objects, object switching hands, floating objects, copper pipe, glue, liquid, " +
  "glue residue outside the joints, visible cement on assembled joints, camera movement, cuts";

function scrub(text: string, fixes: string[], label: string): string {
  let r = text;
  if (/\bcobre\b|\bcopper\b/i.test(r)) {
    fixes.push(`${label}: se cambió cobre por PVC.`);
    r = r.replace(/\bcopper\b/gi, "white PVC").replace(/\bcobre\b/gi, "PVC");
  }
  if (/\b3\d{9}\b|whatsapp/i.test(r)) {
    fixes.push(`${label}: se quitó teléfono/WhatsApp (va en postproducción).`);
    r = r.replace(/\b3\d{9}\b/g, "").replace(/whatsapp/gi, "");
  }
  if (/\b(glue|glueing|gluing|cement|pegante|pegar)\b/i.test(r)) {
    fixes.push(`${label}: se quitó pegante (los modelos fallan en esto).`);
    r = r.replace(/\b(glue|glueing|gluing|cement|pegante|pegar)\b/gi, "");
  }
  return r.trim();
}

function handRule(p: Plan): string {
  const side = p.hand === "left_hand" ? "left" : "right";
  const other = side === "left" ? "right" : "left";
  return (
    `the ${p.activeProp} is held only in the ${side} hand for the whole shot, never switches hands, never dropped; ` +
    `the ${other} hand stays still and mostly out of frame; one single anchored hand or side only`
  );
}

/** Bloque de continuidad que se repite en cada prompt (imagen y video). */
export function sceneLock(p: Plan): string {
  return [
    `Subject: ${p.characterIdentity}.`,
    `Wardrobe: ${p.wardrobe}.`,
    `Location: ${p.location}.`,
    `Lighting: ${p.lighting}.`,
    `Camera: ${p.camera}, locked off, no movement.`,
    `Composition: subject and objects stay centered in the upper four fifths of the frame with margin from the edges; the bottom fifth of the frame is a plain, empty, uncluttered surface with no hands, faces or objects.`,
    `Only these objects exist in the scene: ${p.props.join(", ")}.`,
    `Continuity: ${handRule(p)}. White or gray PVC only, no copper. Already assembled joints are clean, ` +
      `with no visible glue outside. No text, numbers, phone numbers or logos anywhere.`,
  ].join(" ");
}

/** Aplica las reglas del negocio al plan que devuelve la directora. */
export function shieldPlan(raw: Plan): { plan: Plan; fixes: string[] } {
  const fixes: string[] = [];
  const plan: Plan = { ...raw };
  plan.props = (raw.props || []).slice(0, 2);
  if (!plan.props.includes(plan.activeProp)) plan.props = [plan.activeProp, ...plan.props].slice(0, 2);
  plan.startImagePrompt = scrub(raw.startImagePrompt, fixes, "Imagen inicial");
  plan.endImagePrompt = scrub(raw.endImagePrompt, fixes, "Imagen final");
  plan.motionPrompt = scrub(raw.motionPrompt, fixes, "Movimiento");
  plan.negativePrompt = [raw.negativePrompt, NEGATIVE_BASE].filter(Boolean).join(", ");
  return { plan, fixes };
}

export function videoPrompt(p: Plan, seconds: number): string {
  return [
    p.motionPrompt,
    `${seconds}-second single continuous take, camera locked off, no cuts, no zoom.`,
    `Only these objects exist: ${p.props.join(", ")}.`,
    sceneLock(p),
    "The shot ends completely still.",
  ].join(" ");
}

export const DIRECTOR_SYSTEM = `
Eres DirectorIA, directora de reels comerciales de 10 segundos. Tu prioridad absoluta es la REALIDAD FISICA y la CONTINUIDAD.
Recibes un encargo y devuelves SOLO un JSON valido (sin markdown) con estas claves exactas:
{
  "characterIdentity": "descripcion fisica estable de la persona (en ingles)",
  "wardrobe": "vestuario exacto (en ingles)",
  "location": "un unico lugar fijo (en ingles)",
  "lighting": "iluminacion constante (en ingles)",
  "camera": "camara fija, plano medio, sin movimiento (en ingles)",
  "props": ["lista CERRADA de maximo 2 objetos"],
  "activeProp": "el unico objeto que la persona sostiene",
  "hand": "right_hand o left_hand",
  "startImagePrompt": "fotograma INICIAL fotorrealista (ingles), persona sosteniendo el objeto, manos naturales con 5 dedos",
  "endImagePrompt": "fotograma FINAL: misma persona, ropa, lugar, luz y camara; solo cambia levemente la pose (ingles)",
  "motionPrompt": "solo el MOVIMIENTO entre inicio y final, con guion por segundos: 0-3s ..., 3-8s ..., 8-10s termina quieto (ingles)",
  "negativePrompt": "lista de cosas a evitar (ingles)",
  "voiceover": "locucion corta en espanol"
}
REGLAS INQUEBRANTABLES:
1. Una sola accion simple, una sola mano (o un solo lado anclado), un solo objeto activo. El objeto no cambia de mano, no se suelta, no desaparece.
2. Nada de pegante, liquidos, apretar o ensamblar con precision. Solo mostrar, sostener, senalar o girar una pieza ya lista. Las uniones ya armadas se ven limpias, sin pegante por fuera.
3. La otra mano queda quieta y poco visible. Nada de manos cruzadas ni dedos en primer plano.
4. Todo objeto esta sostenido o apoyado; nada flota ni cambia de tamano.
5. Plomeria en Colombia: SOLO PVC blanco o gris. Prohibido cobre.
6. Cero texto, numeros, telefonos o logos con letras en la imagen o el video. El rotulo se pone despues.
7. Camara fija. Un solo plano continuo. El final es estatico.
8. COMPOSICION con espacio para el rotulo: el sujeto y los objetos quedan centrados en los cuatro quintos superiores del encuadre, con margen a los bordes; el quinto inferior queda LIBRE (superficie lisa, piso, mesa o pared), sin manos, caras ni objetos. El rotulo con el contacto se agrega despues en esa franja.
9. Si recibes una IMAGEN DE REFERENCIA, usala solo para fijar el lugar, los materiales y el objeto reales; no copies textos, logos ni telefonos que aparezcan en ella, ni las personas.
`.trim();

export const DIRECTOR_OPTIONS_SYSTEM = `
${DIRECTOR_SYSTEM}

MODO OPCIONES (sustituye el formato de salida anterior): devuelve SOLO este JSON valido, sin markdown:
{"options": [ {<todas las claves del plan anterior>, "title": "nombre corto en espanol, maximo 4 palabras", "summary": "una frase en espanol que cuenta como se vera el reel"}, {...}, {...} ]}
Entrega exactamente 3 opciones DISTINTAS entre si (otro lugar fijo, otro encuadre, otro objeto activo o otra accion simple) y las tres cumplen TODAS las reglas inquebrantables. Si hay imagen de referencia, las tres parten de ella.
`.trim();

export const AUDITOR_SYSTEM = `
Eres el auditor de calidad fisica y continuidad de DirectorIA. Revisas imagenes generadas por IA con criterio MUY estricto.
Revisa: (1) cada mano tiene exactamente 5 dedos y anatomia natural; no hay manos, brazos o extremidades de mas;
(2) ningun objeto esta duplicado, fusionado o flotando; (3) solo existen los objetos permitidos;
(4) el objeto activo esta en la mano asignada; (5) tuberia y accesorios son PVC, nunca cobre;
(6) no hay texto, numeros, telefonos ni logos; (7) la fisica es plausible (gravedad, apoyo, proporciones, sombras);
(8) cara y cuerpo sin deformaciones; (9) las uniones ya armadas estan limpias, sin pegante visible por fuera.
(10) el quinto inferior del encuadre esta libre: es violacion solo si una mano, una cara o un objeto importante lo invade (ahi va el rotulo).
Si hay DOS imagenes (la primera es INICIO, la segunda es FINAL) revisa ademas: misma persona, misma ropa, mismo lugar,
misma luz, misma camara, mismo objeto y en la misma mano, sin objetos que aparezcan o desaparezcan sin razon.
Responde SOLO JSON valido:
{"passed": true|false, "score": 0-100, "violations": ["fallo concreto"], "fix": "cambio concreto al prompt para corregirlo"}
passed solo es true si NO hay ninguna violacion.
`.trim();
