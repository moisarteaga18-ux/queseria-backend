// Ayuda para crear elementos. Los textos van SIEMPRE con textContent (nunca innerHTML con datos), así
// un nombre o una nota con "<script>" se ve como texto y no se ejecuta.

/** el('div', { class: 'x', onclick: fn }, 'texto', otroElemento) */
export function el(etiqueta, atributos = {}, ...hijos) {
  const e = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(atributos || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    // Por CSSOM: la política de seguridad (CSP) no deja usar el atributo style en el HTML
    else if (k === 'style') e.style.cssText = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  agregar(e, hijos);
  return e;
}

function agregar(e, hijos) {
  for (const h of hijos.flat()) {
    if (h == null || h === false) continue;
    e.append(h instanceof Node ? h : document.createTextNode(String(h)));
  }
}

export function vaciar(e, ...hijos) {
  e.replaceChildren();
  agregar(e, hijos);
  return e;
}
