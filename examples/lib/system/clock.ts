import { useSyncExternalStore } from "react";
import { Source } from "./source.js";

const time = new Source(new Date(), (source) => {
  let timer: NodeJS.Timeout;
  const tick = () => {
    source.set(new Date());
    // One wakeup just after each minute starts, when a clock's text changes.
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
  };
  tick();
  return () => clearTimeout(timer);
});

const secondTime = new Source(new Date(), (source) => {
  let timer: NodeJS.Timeout;
  const tick = () => {
    source.set(new Date());
    timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 20);
  };
  tick();
  return () => clearTimeout(timer);
});

const idleSubscribe = () => () => {};

/** The current time, updated every second when SECONDS is true, or at the start of every minute. */
export function useTime(seconds = false, active = true): Date {
  const source = seconds ? secondTime : time;
  return useSyncExternalStore(active ? source.subscribe : idleSubscribe, source.read);
}
