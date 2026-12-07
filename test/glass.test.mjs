import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { encodePNG, pack, reopen, ticket } from '../src/archive.mjs';
import { composite, rgbError } from '../src/blend.mjs';
import { mount, operate } from '../src/desk.mjs';
import { capture, connect, oldAssessment } from '../src/monitor.mjs';
import { compare, permutations, reference, render, sample } from '../src/raster.mjs';
import { inRaster, openScene, orderAt, projected } from '../src/scene.mjs';

const make = () => mount('Crossing', 'GS-12345678');
const scene = openScene('Crossing');
const print = state => operate(state, { type: 'full' });
const at = (state, name) => operate(state, { type: 'connect', name });
const read = state => operate(state, { type: 'capture' });
const work = print(make());
const rgba = (r, g, b, a) => [r, g, b, a];
const pane = (color, opacity) => ({ color, opacity });

test('scene: camera set provides three independent geometry records', () => {
  assert.deepEqual(projected(scene, 0, 0).map(({depth}) => depth), [0,35,11]);
});
test('scene: crossing creates four far-to-near orders', () => {
  const actual = [0,3,4,7].map(x => orderAt(scene,x,1).join(' '));
  assert.deepEqual(actual, ['Teal Violet Amber','Teal Amber Violet','Amber Teal Violet','Amber Violet Teal']);
});
test('scene: depth order on reversed slope is mirrored', () => {
  const reverse = openScene('Reverse slope');
  for (let x=0;x<8;x+=1) assert.deepEqual(orderAt(reverse,x,1),orderAt(scene,7-x,1));
});
test('scene: camera includes final pixel and excludes outer edges', () => {
  assert.equal(inRaster(7,2),true); assert.equal(inRaster(8,2),false); assert.equal(inRaster(0,3),false);
});
test('scene: fractional coordinates do not masquerade as a pixel', () => {
  assert.throws(() => projected(scene,0.5,1), /within the camera/);
});
test('scene: choice and stock records are independently validated', () => {
  assert.throws(() => openScene('Missing'), /known set/);
  const changed=openScene('Crossing'); changed.panes[0].color[0]=0;
  assert.equal(openScene('Crossing').panes[0].color[0],240);
});

test('blend: clear canvas stays fully transparent', () => assert.deepEqual(composite([]),rgba(0,0,0,0)));
test('blend: a transparent colored pane cannot add hidden pigment', () => {
  assert.deepEqual(composite([pane([255,24,88],0)]),rgba(0,0,0,0));
});
test('blend: half opacity keeps straight color in real pixels', () => {
  assert.deepEqual(composite([pane([240,32,32],0.5)]),rgba(240,32,32,128));
});
test('blend: an opaque foreground replaces actual background color', () => {
  assert.deepEqual(composite([pane([255,0,0],0.5),pane([0,127,255],1)]),rgba(0,127,255,255));
});
test('blend: source-over order changes color while keeping alpha', () => {
  const a=pane([240,32,32],0.5), b=pane([32,235,110],0.5);
  assert.deepEqual(composite([a,b]),rgba(101,167,84,191));
  assert.deepEqual(composite([b,a]),rgba(171,100,58,191));
});
test('blend: error uses largest RGB channel and ignores alpha', () => {
  assert.equal(rgbError(rgba(72,117,173,223),rgba(102,88,162,0)),30);
});

test('raster: output buffer contains complete straight RGBA pixels', () => {
  const pixels=reference(scene);
  assert.equal(pixels.length,24); assert.ok(pixels.every(pixel=>pixel.length===4&&pixel[3]===223));
});
test('raster: adjacent middle sample colors follow actual depth swap', () => {
  const pixels=reference(scene);
  assert.deepEqual([sample(pixels,3,1),sample(pixels,4,1)],[rgba(102,88,162,223),rgba(72,117,173,223)]);
});
test('raster: one whole-camera order cannot match both hard anchors', () => {
  for (const order of permutations) {
    const witnesses=compare(scene,render(scene,order)).witnesses;
    assert.ok(witnesses.some(({actual,target})=>rgbError(actual,target)>0));
  }
});
test('raster: an incomplete or repeated pane order never renders', () => {
  assert.throws(() => render(scene,['Teal','Teal','Amber']), /exactly once/);
  assert.throws(() => render(scene,['Teal','Amber']), /exactly once/);
});
test('raster: pixel API validates bounds and returns a separate sample', () => {
  const pixels=reference(scene); const actual=sample(pixels,1,1); actual[0]=0;
  assert.equal(sample(pixels,1,1)[0],156); assert.throws(()=>sample(pixels,-1,1),/outside/);
});
test('raster: full camera comparison reports zero altered pixels', () => {
  const result=compare(scene,reference(scene));
  assert.equal(result.maximum,0);assert.equal(result.errorPixels,0);
});

test('desk: actual print uses order and leaves prior board untouched', () => {
  const prior=make(); const result=operate(prior,{type:'print',order:['Amber','Teal','Violet']});
  assert.equal(prior.rendered,null);
  assert.deepEqual(result.rendered.raster[0],rgba(72,117,173,223));
  assert.equal(result.commands.length,1);
});
test('desk: diagnostic full render is stored as an actual version', () => {
  assert.equal(work.rendered.id,'GS-12345678/1-full');
  assert.deepEqual(work.rendered.raster,reference(scene));
});
test('desk: no reading before selecting a site on an actual board', () => {
  assert.throws(()=>read(work),/Connect/);assert.throws(()=>at(make(),'Verified'),/rendered board/);
});
test('desk: new print clears previous monitor evidence', () => {
  const first=read(at(work,'Verified'));const repeat=print(first);
  assert.notEqual(first.rendered.id,repeat.rendered.id);assert.equal(repeat.monitor,null);
});
test('desk: an unknown or over-specified command cannot mutate state', () => {
  const starting=make();
  assert.throws(()=>operate(starting,{type:'capture',name:'Offset'}),/fields/);
  assert.throws(()=>operate(starting,{type:'release'}),/Unknown/);
  assert.deepEqual(starting.commands,[]);
});
test('desk: invalid camera id is rejected', () => assert.throws(()=>mount('Crossing','no'),/board number/));

test('monitor: source render identity is part of a new connection', () => {
  const observed=connect(work.rendered,'Verified');
  assert.equal(observed.source,work.rendered.id);assert.equal(observed.serial,'VR-61');
});
test('monitor: actual local point plus origin returns first camera point', () => {
  const first=read(at(work,'Offset')).monitor.readings[0];
  assert.deepEqual(first.local.map((v,i)=>v+first.origin[i]),[1,1]);
  assert.deepEqual(first.rgba,rgba(156,75,103,223));
});
test('monitor: old alpha gate misaccepts the real shifted color', () => {
  const verified=read(read(at(work,'Verified'))).monitor.readings;
  const offset=read(read(at(work,'Offset'))).monitor.readings;
  assert.equal(oldAssessment(verified),'Accepted · alpha');assert.equal(oldAssessment(offset),'Accepted · alpha');
  assert.deepEqual(verified[1].rgba,rgba(72,117,173,223));assert.deepEqual(offset[1].rgba,rgba(102,88,162,223));
});
test('monitor: missing second window stays null and pending', () => {
  const covered=read(read(at(work,'Covered'))).monitor.readings;
  assert.equal(covered[1].missing,true);assert.equal(covered[1].rgba,null);assert.equal(oldAssessment(covered),'Pending');
});
test('monitor: an old receiver cannot read from a new source', () => {
  const old=at(work,'Verified').monitor;
  assert.throws(()=>capture(print(work).rendered,old),/actual board/);
});
test('monitor: third attempt is blocked', () => assert.throws(()=>read(read(read(at(work,'Verified')))),/Both display windows/));

test('archive: full board open restores independent first read exactly', () => {
  const first=read(at(work,'Offset'));
  assert.deepEqual(reopen(pack(first)),first);
});
test('archive: real raster tampering fails replay even with an intact checksum', () => {
  const changed=structuredClone(work);changed.rendered.raster[0][0]=0;
  assert.throws(()=>reopen(pack(changed)),/Actual pixels/);
});
test('archive: stored second window changed after capture is rejected', () => {
  const changed=read(read(at(work,'Covered')));changed.monitor.readings[1].rgba=[0,0,0,0];
  assert.throws(()=>reopen(pack(changed)),/Actual pixels/);
});
test('archive: initial board can round-trip without making a fake print', () => {
  assert.deepEqual(reopen(pack(make())),make()); assert.throws(()=>ticket(work),/actual display window/);
});
test('archive: ticket ties recorded origin and missing status to current version', () => {
  const report=ticket(read(read(at(work,'Covered'))));
  assert.equal(report.source,work.rendered.id);assert.equal(report.display,'Covered');assert.equal(report.readings[1].rgba,null);
});
test('archive: PNG data decodes to actual camera-size straight RGBA', async () => {
  const bytes=Buffer.from(await encodePNG(work.rendered.raster));
  assert.equal(bytes.readUInt32BE(16),8);assert.equal(bytes.readUInt32BE(20),3);
  const length=bytes.readUInt32BE(33);assert.equal(bytes.toString('ascii',37,41),'IDAT');
  const data=inflateSync(bytes.subarray(41,41+length));assert.equal(data.length,99);
  assert.deepEqual([...data.subarray(1,5)],rgba(156,75,103,223));
  assert.deepEqual([...data.subarray(17,21)],rgba(72,117,173,223));
});
