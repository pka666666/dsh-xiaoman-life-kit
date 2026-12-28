// Serialize optional DSH settings mirrors in the order local config commits are accepted.
export function createSettingsMirrorQueue(){
  let tail=Promise.resolve()
  return task=>{
    if(typeof task!=='function')throw new TypeError('settings mirror task must be a function')
    const current=tail.then(task,task)
    tail=current.then(()=>undefined,()=>undefined)
    return current
  }
}
