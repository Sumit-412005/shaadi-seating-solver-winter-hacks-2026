import { isTerminalJobStatus } from '@shaadi/domain';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '../auth/AuthContext.jsx';
import { pollJob } from '../lib/jobPolling.js';
import { buildSeatingView } from '../lib/seating.js';

const EventDataContext = createContext(null);

const PARTS = Object.freeze(['event', 'summary', 'families', 'guests', 'tables', 'relationships']);

/**
 * How each part of the data is loaded. With the summary come the seats of the active plan, because both change together.
 * @param {ReturnType<typeof import('../api/seatingApi.js').createSeatingApi>} api
 */
const loadersOf = (api, eventId, options) => ({
  event: async () => ({ event: await api.getEvent(eventId, options) }),
  summary: async () => {
    const summary = await api.getSummary(eventId, options);
    return { summary, assignments: summary.activePlan ? (await api.getActivePlan(eventId, options)).assignments : null };
  },
  families: async () => ({ families: await api.listFamilies(eventId, options) }),
  guests: async () => ({ guests: await api.listGuests(eventId, options) }),
  tables: async () => ({ tables: await api.listTables(eventId, options) }),
  relationships: async () => ({ relationships: await api.listRelationships(eventId, options) }),
});

/** `rounds` has the number of the latest answered request for each part, `missed` the errors of those that failed. */
const LOADING = Object.freeze({ status: 'LOADING', error: null, data: null, rounds: {}, missed: {} });

/**
 * Takes over the answers for some parts. An answer that arrives after the answer to a later request is ignored.
 * A part that could not be loaded keeps its older data.
 * @param {typeof LOADING} state
 * @param {Array<{ part: string, round: number, loaded?: object, error?: any }>} answers
 */
function withAnswers(state, answers) {
  const next = { ...state, data: { ...state.data }, rounds: { ...state.rounds }, missed: { ...state.missed } };
  for (const { part, round, loaded, error } of answers.filter((answer) => !(answer.round < state.rounds[answer.part]))) {
    next.rounds[part] = round;
    delete next.missed[part];
    if (error) next.missed[part] = error;
    else Object.assign(next.data, loaded);
  }
  return next;
}

/**
 * The data of one event, shared by all its screens, so that changing the screen loads nothing again.
 * It also follows the optimization job of the event, whatever screen is open.
 */
export function EventDataProvider({ eventId, children }) {
  const api = useApi();
  const [state, setState] = useState(LOADING);
  const [job, setJob] = useState({ current: null, error: null });
  const lifetime = useRef(new AbortController());
  const latestRound = useRef(0);

  const request = useCallback(
    (parts, signal) => {
      const round = (latestRound.current += 1);
      const loaders = loadersOf(api, eventId, { signal });
      return Promise.all(parts.map((part) => loaders[part]().then((loaded) => ({ part, round, loaded }), (error) => ({ part, round, error }))));
    },
    [api, eventId],
  );

  /**
   * Loads some parts again, without a list all of them. This never fails, because whatever made it necessary is
   * stored already. What cannot be loaded is in `refreshError`, and the screens say that their data may be older.
   * @param {Array<string>} [parts]
   */
  const refresh = useCallback(
    async (parts = PARTS) => {
      const { signal } = lifetime.current;
      const answers = await request(parts, signal);
      if (!signal.aborted) setState((previous) => withAnswers(previous, answers));
    },
    [request],
  );

  /** Follows a job to its end and loads its result. @returns {Promise<object|null>} `null` without an end: the screen was closed, or the connection was lost. */
  const follow = useCallback(
    async (started) => {
      const { signal } = lifetime.current;
      setJob({ current: started, error: null });
      try {
        const ended = await pollJob({
          getJob: (pollSignal) => api.getJob(eventId, started.id, { signal: pollSignal }),
          onUpdate: (current) => setJob({ current, error: null }),
          signal,
        });
        // Everything, because the job has worked with guests and tables that may be newer than the ones on the screen.
        await refresh();
        return ended;
      } catch (error) {
        if (!signal.aborted) setJob((previous) => ({ ...previous, error }));
        return null;
      }
    },
    [api, eventId, refresh],
  );

  const load = useCallback(async () => {
    lifetime.current.abort();
    const controller = new AbortController();
    lifetime.current = controller;
    const { signal } = controller;
    setState(LOADING);
    setJob({ current: null, error: null });
    try {
      const [answers, { jobs }] = await Promise.all([request(PARTS, signal), api.listJobs(eventId, { signal })]);
      if (signal.aborted) return;
      const failed = answers.find(({ error }) => error);
      if (failed) throw failed.error;
      setState(withAnswers({ ...LOADING, status: 'READY' }, answers));
      if (jobs.length === 0) return;
      setJob({ current: jobs[0], error: null });
      // A job that was started before the page was loaded, or in another tab.
      if (!isTerminalJobStatus(jobs[0].status)) follow(jobs[0]);
    } catch (error) {
      if (!signal.aborted) setState({ ...LOADING, status: 'FAILED', error });
    }
  }, [api, eventId, request, follow]);

  useEffect(() => {
    load();
    return () => lifetime.current.abort();
  }, [load]);

  const { status, error, data, missed } = state;
  const view = useMemo(() => (data ? buildSeatingView(data) : null), [data]);
  const value = useMemo(
    () => ({
      status,
      error,
      data,
      eventId,
      view,
      plan: data?.summary.activePlan ?? null,
      reload: load,
      refresh,
      /** Why some of the data may be older than the data of the backend, or `null`. */
      refreshError: Object.values(missed)[0] ?? null,
      refreshAgain: () => refresh(Object.keys(missed)),
      /** The latest job of the event, as the backend reports it. */
      job: job.current,
      jobError: job.error,
      isOptimizing: job.current !== null && !isTerminalJobStatus(job.current.status) && job.error === null,
      /**
       * @param {'FULL'|'INCREMENTAL'} mode
       * @param {object} [options]
       * @returns {Promise<object>} The job at its end, or as it was started if the connection to it was lost.
       */
      optimize: async (mode, options) => {
        const started = await api.startJob(eventId, mode, options);
        return (await follow(started)) ?? started;
      },
      /** Looks again after the connection was lost. */
      resumeJob: () => job.current && follow(job.current),
    }),
    [status, error, data, missed, eventId, view, load, refresh, job, follow, api],
  );
  return <EventDataContext value={value}>{children}</EventDataContext>;
}

/** @returns {any} See `EventDataProvider`. */
export const useEventData = () => useContext(EventDataContext);
