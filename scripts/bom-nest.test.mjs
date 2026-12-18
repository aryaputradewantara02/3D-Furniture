import assert from 'node:assert/strict'
import { billOfMaterials, initialState, resolve } from '../src/editor/engine.js'
import { MATERIALS, TEMPLATE } from '../src/editor/data.js'
const mats = Object.fromEntries(MATERIALS.map(m=>[m.id,m]))
function panel(x,y,z,n) {
 const row = billOfMaterials({parts:[{name:'Panel',kind:'panel',active:true,instances:Array.from({length:n},()=>({m:mats.hmr18,size:{x,y,z}}))}]}).rows[0]
 assert.equal(row.cost,row.qty*mats.hmr18.price.value)
 return row
}
assert.equal(panel(18,2000,600,2).qty,2,'dua sisi tegak tidak muat karena lebar sayatan')
assert.equal(panel(2000,18,598,2).qty,1)
assert.equal(panel(1220,18,650,2).qty,2)
assert.equal(panel(18,2000,600,2).detail.includes('2.000×600'),true)
assert.match(panel(2440,18,1220,1).detail,/sambungan/)
assert.equal(billOfMaterials(resolve(TEMPLATE,initialState(TEMPLATE),mats)).total,565000)
console.log('BOM nesting OK')