import { capture, connect } from './monitor.mjs';
import { planFromSolution, renderAssignment, solveTicket } from './enhance.mjs';
import { reference, render, stableOrder } from './raster.mjs';
import { names, openScene } from './scene.mjs';

export function mount(stock, id = `GS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`) {
  if (!/^GS-[A-F0-9]{8}$/.test(id)) throw new Error('Invalid camera board number.');
  return { id, scene: openScene(stock), rendered: null, monitor: null, commands: [], enhancement: null };
}

const orderFields = { print: 'order', full: null, connect: 'name', capture: null, enhance: 'plan' };

function validatePlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('Invalid enhancement plan.');
  if (!['trial', 'ticket'].includes(plan.mode)) throw new Error('Unknown enhancement mode.');
  const opacities = plan.opacities;
  if (!opacities || ['Amber', 'Teal', 'Violet'].some(name => !['1/4', '1/2', '3/4'].includes(opacities[name]))) {
    throw new Error('Each pane opacity must be 1/4, 1/2 or 3/4.');
  }
  if (plan.mode === 'ticket' && (!plan.ticket || plan.ticket.schema !== 'glass-sort.work-order/v1')) {
    throw new Error('A ticket adoption must carry its work-order record.');
  }
  return plan;
}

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
    case 'enhance': {
      const plan = validatePlan(command.plan);
      const raster = renderAssignment(state.scene, plan.opacities);
      const label = plan.mode === 'trial' ? 'trial' : 'enhance';
      state.rendered = { id: `${state.id}/${state.commands.length + 1}-${label}`, order: null, raster, enhancement: structuredClone(plan) };
      state.enhancement = structuredClone(plan);
      state.monitor = null;
      break;
    }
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

// Solve a work order and immediately adopt the deterministic auto choice.
// When no assignment satisfies the hard lines, the previous state is returned
// untouched ("无解保上一张成件").
export function resolveAdoption(previous, rawTicket) {
  const solution = solveTicket(previous.scene, rawTicket);
  if (solution.status === 'empty') {
    return { state: previous, solution, adopted: false, plan: null };
  }
  const plan = planFromSolution(previous.scene, solution);
  const state = operate(previous, { type: 'enhance', plan });
  return { state, solution, adopted: true, plan };
}
