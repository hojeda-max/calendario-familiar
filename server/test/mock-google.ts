// Servidor simulado de Google OAuth + Calendar API para pruebas de integración.
// Reproduce lo esencial: syncToken incremental, eventos recurrentes con excepciones,
// cancelaciones, etag/If-Match, ids de cliente, 410 Gone e invalid_grant.
import { createServer, type Server } from 'node:http';

export interface MockEvent {
  id: string;
  summary: string;
  start: { date?: string; dateTime?: string; timeZone?: string };
  end: { date?: string; dateTime?: string; timeZone?: string };
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: { dateTime?: string; date?: string };
  status: 'confirmed' | 'cancelled';
  seq: number;
  etag: string;
  iCalUID: string;
  organizer?: { email: string; self?: boolean };
  location?: string;
  description?: string;
  reminders?: unknown;
  colorId?: string;
}

export class MockGoogle {
  seq = 1;
  calendars = new Map<string, { accessRole: string; summary: string; primary?: boolean; events: Map<string, MockEvent> }>();
  requests: string[] = [];
  revoked = false;
  expireTokens = false;
  server!: Server;

  addCalendar(id: string, summary: string, accessRole = 'owner', primary = false) {
    this.calendars.set(id, { accessRole, summary, primary, events: new Map() });
  }
  put(calId: string, ev: Partial<MockEvent> & { id: string }) {
    const cal = this.calendars.get(calId)!;
    const prev = cal.events.get(ev.id);
    const seq = ++this.seq;
    const merged = { status: 'confirmed', iCalUID: `${ev.id}@google.com`, organizer: { email: calId, self: true }, ...prev, ...ev, seq, etag: `"e${seq}"` } as MockEvent;
    cal.events.set(ev.id, merged);
    return merged;
  }
  cancel(calId: string, id: string) {
    const ev = this.calendars.get(calId)!.events.get(id)!;
    this.put(calId, { ...ev, status: 'cancelled' });
  }

  private instances(cal: { events: Map<string, MockEvent> }, master: MockEvent, timeMin: string, timeMax: string) {
    const out: any[] = [];
    const allDay = Boolean(master.start.date);
    const start = new Date(allDay ? master.start.date + 'T00:00:00Z' : master.start.dateTime!);
    const dur = new Date(allDay ? master.end.date + 'T00:00:00Z' : master.end.dateTime!).getTime() - start.getTime();
    const step = master.recurrence?.[0].includes('DAILY') ? 864e5 : 7 * 864e5;
    for (let i = 0; i < 20; i++) {
      const s = new Date(start.getTime() + i * step);
      const e = new Date(s.getTime() + dur);
      if (e.toISOString() < timeMin || s.toISOString() > timeMax) continue;
      const stamp = allDay ? s.toISOString().slice(0, 10).replace(/-/g, '') : s.toISOString().replace(/[-:]/g, '').replace('.000', '');
      const id = `${master.id}_${stamp}`;
      const exc = cal.events.get(id);
      if (exc?.status === 'cancelled') continue;
      if (exc) {
        out.push(this.serialize(exc));
        continue;
      }
      const t = (d: Date) => (allDay ? { date: d.toISOString().slice(0, 10) } : { dateTime: d.toISOString(), timeZone: master.start.timeZone });
      out.push({
        ...this.serialize(master),
        id,
        recurrence: undefined,
        recurringEventId: master.id,
        originalStartTime: t(s),
        start: t(s),
        end: t(e),
      });
    }
    return out;
  }

  serialize(e: MockEvent) {
    const { seq, ...rest } = e;
    return { ...rest, kind: 'calendar#event', htmlLink: `https://calendar.google.com/event?eid=${e.id}`, updated: new Date().toISOString() };
  }

  start(port: number) {
    this.server = createServer(async (req, res) => {
      const url = new URL(req.url!, `http://localhost:${port}`);
      let body = '';
      for await (const c of req) body += c;
      this.requests.push(`${req.method} ${url.pathname}${url.search}`);
      const send = (code: number, data?: unknown) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(data === undefined ? '' : JSON.stringify(data));
      };
      if (url.pathname === '/token') {
        if (this.revoked) return send(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
        return send(200, { access_token: 'at-' + Date.now(), expires_in: 3600, scope: 'x', token_type: 'Bearer' });
      }
      const p = url.pathname.replace('/calendar/v3', '').split('/').map(decodeURIComponent);
      if (p[1] === 'users' && p[3] === 'calendarList') {
        return send(200, {
          items: [...this.calendars].map(([id, c]) => ({ id, summary: c.summary, accessRole: c.accessRole, primary: c.primary, timeZone: 'America/Argentina/Buenos_Aires' })),
        });
      }
      if (p[1] !== 'calendars') return send(404, { error: { message: 'not found' } });
      const cal = this.calendars.get(p[2]);
      if (!cal) return send(404, { error: { message: 'Not Found' } });
      const evId = p[4];
      const json = body ? JSON.parse(body) : {};

      if (!evId && req.method === 'GET') {
        const st = url.searchParams.get('syncToken');
        if (st) {
          if (this.expireTokens) return send(410, { error: { message: 'Sync token is no longer valid', errors: [{ reason: 'fullSyncRequired' }] } });
          const since = Number(st.replace('tok-', ''));
          const items = [...cal.events.values()].filter((e) => e.seq > since).map((e) => this.serialize(e));
          return send(200, { items, nextSyncToken: 'tok-' + this.seq });
        }
        const items = [...cal.events.values()].filter((e) => e.status !== 'cancelled').map((e) => this.serialize(e));
        return send(200, { items, nextSyncToken: 'tok-' + this.seq });
      }
      if (!evId && req.method === 'POST') {
        if (cal.accessRole === 'reader') return send(403, { error: { message: 'Forbidden', errors: [{ reason: 'forbidden' }] } });
        const id = json.id ?? 'srv' + this.seq + Math.random().toString(36).slice(2, 6);
        if (json.id && cal.events.has(json.id)) return send(409, { error: { message: 'The requested identifier already exists.', errors: [{ reason: 'duplicate' }] } });
        return send(200, this.serialize(this.put(p[2], { ...json, id })));
      }
      if (evId && p[5] === 'instances') {
        const master = cal.events.get(evId);
        if (!master) return send(404, { error: { message: 'Not Found' } });
        return send(200, { items: this.instances(cal, master, url.searchParams.get('timeMin')!, url.searchParams.get('timeMax')!) });
      }
      if (evId && p[5] === 'move') {
        const ev = cal.events.get(evId)!;
        const dest = url.searchParams.get('destination')!;
        this.cancel(p[2], evId);
        const moved = this.put(dest, { ...ev, id: evId });
        return send(200, this.serialize(moved));
      }
      // Instancia que todavía no existe como excepción.
      let ev = cal.events.get(evId);
      if (!ev && evId.includes('_')) {
        const master = cal.events.get(evId.split('_')[0]);
        if (master) {
          const inst = this.instances(cal, master, '2000-01-01', '2100-01-01').find((i) => i.id === evId);
          if (inst) ev = { ...inst, seq: 0, etag: master.etag } as MockEvent;
        }
      }
      if (!ev || ev.status === 'cancelled') return send(req.method === 'DELETE' ? 410 : 404, { error: { message: 'Not Found' } });
      if (req.method === 'GET') return send(200, this.serialize(ev));
      if (cal.accessRole === 'reader') return send(403, { error: { message: 'Forbidden', errors: [{ reason: 'forbidden' }] } });
      if (req.method === 'PATCH') {
        const im = req.headers['if-match'];
        if (im && im !== ev.etag) return send(412, { error: { message: 'Precondition Failed', errors: [{ reason: 'conditionNotMet' }] } });
        return send(200, this.serialize(this.put(p[2], { ...ev, ...json, id: evId })));
      }
      if (req.method === 'DELETE') {
        this.put(p[2], { ...ev, id: evId, status: 'cancelled' });
        return send(204);
      }
      send(405, {});
    });
    return new Promise<void>((r) => this.server.listen(port, r));
  }
  stop() {
    this.server.closeAllConnections();
    return new Promise<void>((r) => this.server.close(() => r()));
  }
}
