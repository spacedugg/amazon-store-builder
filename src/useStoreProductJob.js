import { staffFetch } from './storeAccess';
import { useEffect, useRef, useState } from 'react';

const initial = { job: null, error: '', busy: false };
const running = job => job && ['queued', 'running'].includes(job.status);

export default function useStoreProductJob(storeId, token, visible, applyProducts) {
  const [state, setState] = useState(initial);
  const apply = useRef(applyProducts);
  apply.current = applyProducts;
  const session = useRef(null);

  async function call(active, action) {
    const sequence = ++active.sequence;
    const response = await staffFetch('/api/product-load', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({ storeId:active.storeId, token:active.token, action, cursor:active.cursor }),
      signal:active.controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (session.current !== active || sequence !== active.sequence) return;
    if (!response.ok) throw Error(data.error || 'Produktabruf nicht erreichbar.');
    active.cursor = Math.max(active.cursor, data.cursor || 0);
    if (data.products?.length) apply.current(data.products, data.marketplace);
    setState(current => ({ ...current, job:data.job, error:'' }));
    return data;
  }

  useEffect(() => {
    setState(initial);
    if (!visible || !storeId || !token) { session.current = null; return; }
    const active = { storeId, token, cursor:0, sequence:0, controller:new AbortController(), busy:false };
    session.current = active;
    let timer;
    async function poll() {
      let delay = 10000;
      try {
        if (!active.busy) {
          const data = await call(active, 'status');
          delay = data?.more ? 0 : running(data?.job) ? 4000 : 12000;
        }
      } catch (error) {
        if (session.current === active && !active.controller.signal.aborted) {
          setState(current => ({ ...current, error:error.message }));
        }
      } finally {
        if (session.current === active) timer = setTimeout(poll,delay);
      }
    }
    poll();
    return () => {
      session.current = null;
      active.controller.abort();
      clearTimeout(timer);
    };
  }, [storeId, token, visible]);

  async function act(action) {
    const active = session.current;
    if (!active) {
      setState({ ...initial, error:'Bitte den Store zuerst speichern. Der Abruf verwendet die zuletzt gespeicherten ASINs.' });
      return;
    }
    if (active.busy) return;
    active.busy = true;
    setState(current => ({ ...current, busy:true, error:'' }));
    try {
      await call(active, action);
    } catch (error) {
      if (session.current === active) setState(current => ({ ...current, error:error.message }));
    } finally {
      active.busy = false;
      if (session.current === active) setState(current => ({ ...current, busy:false }));
    }
  }

  return { ...state, running:running(state.job), start:() => act('start'), cancel:() => act('cancel') };
}
