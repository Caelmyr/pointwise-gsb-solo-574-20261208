import { capture, connect } from './monitor.mjs';
import { reference, render, stableOrder } from './raster.mjs';
import { names, openScene } from './scene.mjs';

export function mount(stock, id = `GS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`) {
  if (!/^GS-[A-F0-9]{8}$/.test(id)) throw new Error('Invalid camera board number.');
  return { id, scene: openScene(stock), rendered: null, monitor: null, commands: [] };
}

const orderFields = { print: 'order', full: null, connect: 'name', capture: null };

export function operate(previous, command) {
  const type = command?.type;
  if (!Object.hasOwn(orderFields, type)) throw new Error('Unknown board operation.');
  const field = orderFields[type];
  if (Object.keys(command).length !== (field ? 2 : 1) || (field && !Object.hasOwn(command, field))) throw new Error('Invalid board operation fields.');
  const state = structuredClone(previous);
  switch (type) {
    case 'print': {
      const order = stableOrder(command.order);
      state.rendered = { id: `${state.id}/${state.commands.length + 1}-${order.map(name => names.indexOf(name)).join('')}`, order,
        raster: render(state.scene, order) };
      state.monitor = null;
      break;
    }
    case 'full':
      state.rendered = { id: `${state.id}/${state.commands.length + 1}-full`, order: null, raster: reference(state.scene) };
      state.monitor = null;
      break;
    case 'connect':
      state.monitor = connect(state.rendered, command.name);
      break;
    case 'capture':
      if (!state.monitor) throw new Error('Connect a display before reading.');
      state.monitor.readings.push(capture(state.rendered, state.monitor));
      break;
  }
  state.commands.push(structuredClone(command));
  return state;
}
