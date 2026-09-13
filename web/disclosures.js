export function rememberDisclosures(root,scope) {
  let values={};try{values=JSON.parse(localStorage.getItem('otaku-disclosures-v1')||'{}');}catch{}
  for(const [index,detail] of [...root.querySelectorAll('details')].entries()) {
    const key=scope+':'+(detail.dataset.disclosure||detail.className||index)+':'+index;
    if(typeof values[key]==='boolean')detail.open=values[key];
    detail.addEventListener('toggle',()=>{values[key]=detail.open;try{localStorage.setItem('otaku-disclosures-v1',JSON.stringify(values));}catch{}});
  }
}
