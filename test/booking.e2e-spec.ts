import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { AuditService } from '../src/common/audit/audit.service.js';
import { sha256 } from '../src/common/crypto.js';
import type { Role } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const ORIGIN = 'http://localhost:3000';
const HOUR = 60 * 60_000;

interface Visit {
  id: string;
  serial: number;
  version: number;
  status: string;
}

describe('Booking and queue (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let counter = 0;

  const get = (path: string, cookie: string) =>
    request(app.getHttpServer()).get(`/api${path}`).set('Cookie', cookie);
  const send = (path: string, body: object, cookie: string) =>
    request(app.getHttpServer())
      .post(`/api${path}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);
  const put = (path: string, cookie: string) =>
    request(app.getHttpServer())
      .put(`/api${path}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie);

  /** A user with a session, made directly because login has its own tests. */
  const makeUser = async (role: Role, branchId?: string) => {
    const name = `book${++counter}`;
    const user = await prisma.user.create({
      data: {
        email: `${name}@healthcare.test`,
        fullName: name,
        role,
        branchId,
        passwordHash: 'x',
      },
    });
    await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: sha256(name),
        expiresAt: new Date(Date.now() + HOUR),
      },
    });
    return { user, cookie: `session=${name}` };
  };
  const makePatient = async () => {
    const login = await makeUser('PATIENT');
    const patient = await prisma.patient.create({
      data: {
        fullName: login.user.fullName,
        phone: `0180${counter}`,
        dateOfBirth: new Date('1990-01-01'),
        sex: 'OTHER',
        userId: login.user.id,
      },
    });
    return { ...login, patient };
  };
  /** A clinic whose doctor works around the clock, so "now" is always inside. */
  const makeClinic = async () => {
    const branch = await prisma.branch.create({
      data: { name: `Clinic ${++counter}`, address: 'Dhaka', timezone: 'UTC' },
    });
    const doctorUser = await makeUser('DOCTOR');
    const doctor = await prisma.doctor.create({
      data: { userId: doctorUser.user.id },
    });
    await prisma.schedule.createMany({
      data: Array.from({ length: 7 }, (_, weekday) => ({
        doctorId: doctor.id,
        branchId: branch.id,
        weekday,
        startMinute: 0,
        endMinute: 1440,
        slotMinutes: 30,
      })),
    });
    const reception = await makeUser('RECEPTIONIST', branch.id);
    return {
      branch,
      doctor,
      doctorCookie: doctorUser.cookie,
      reception: reception.cookie,
    };
  };
  const tomorrow = (hour: number) => {
    const day = new Date(Date.now() + 24 * HOUR);
    return new Date(
      Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour),
    ).toISOString();
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });
  afterAll(() => app.close());

  describe('booking', () => {
    it('gives one slot to exactly one of 10 people asking at once', async () => {
      const { doctor } = await makeClinic();
      const patients = await Promise.all(
        Array.from({ length: 10 }, makePatient),
      );
      const body = { doctorId: doctor.id, startsAt: tomorrow(9) };
      const answers = await Promise.all(
        patients.map(({ cookie }) => send('/appointments', body, cookie)),
      );
      expect(answers.filter(({ status }) => status === 201)).toHaveLength(1);
      const refused = answers.filter(({ body }) => body.code === 'SLOT_TAKEN');
      expect(refused.map(({ status }) => status)).toEqual(Array(9).fill(409));
      expect(
        await prisma.appointment.count({ where: { doctorId: doctor.id } }),
      ).toBe(1);
    });

    it('is refused by the database even without the checks in the code', async () => {
      const { doctor, branch } = await makeClinic();
      const [a, b] = await Promise.all([makePatient(), makePatient()]);
      const visit = {
        doctorId: doctor.id,
        branchId: branch.id,
        serial: 1,
        startsAt: new Date(tomorrow(9)),
        endsAt: new Date(tomorrow(10)),
      };
      await prisma.appointment.create({
        data: { ...visit, patientId: a.patient.id },
      });
      await expect(
        prisma.appointment.create({
          data: { ...visit, patientId: b.patient.id },
        }),
      ).rejects.toThrow();
    });

    it('does not let a patient be in two places at once', async () => {
      const [one, two] = await Promise.all([makeClinic(), makeClinic()]);
      const { cookie } = await makePatient();
      const answers = await Promise.all(
        [one, two].map(({ doctor }) =>
          send(
            '/appointments',
            { doctorId: doctor.id, startsAt: tomorrow(9) },
            cookie,
          ),
        ),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(answers.find(({ status }) => status === 409)?.body.code).toBe(
        'PATIENT_BUSY',
      );
    });

    it('saves nothing when something fails in the middle', async () => {
      const { doctor } = await makeClinic();
      const { cookie, user } = await makePatient();
      const audit = vi
        .spyOn(app.get(AuditService), 'record')
        .mockRejectedValueOnce(new Error('disk full'));
      const res = await send(
        '/appointments',
        { doctorId: doctor.id, startsAt: tomorrow(9) },
        cookie,
      );
      audit.mockRestore();
      expect(res.status).toBe(500);
      expect(
        await prisma.appointment.count({ where: { doctorId: doctor.id } }),
      ).toBe(0);
      expect(
        await prisma.notification.count({ where: { userId: user.id } }),
      ).toBe(0);
    });

    it('frees the slot after a cancellation and keeps the serial by position', async () => {
      const { doctor } = await makeClinic();
      const [a, b] = await Promise.all([makePatient(), makePatient()]);
      const body = { doctorId: doctor.id, startsAt: tomorrow(9) };
      const first = await send('/appointments', body, a.cookie);
      expect(first.body.serial).toBe(19); // 9:00 is slot 19 of a day of half hours
      const visit = first.body as Visit;
      await send(
        `/appointments/${visit.id}/cancel`,
        { version: visit.version },
        a.cookie,
      );
      const second = await send('/appointments', body, b.cookie);
      expect([second.status, second.body.serial]).toEqual([201, 19]);
    });

    it('refuses times outside the plan and in the past', async () => {
      const { doctor } = await makeClinic();
      const { cookie } = await makePatient();
      const book = (startsAt: string) =>
        send('/appointments', { doctorId: doctor.id, startsAt }, cookie);
      const odd = new Date(Date.parse(tomorrow(9)) + 7 * 60_000).toISOString();
      expect((await book(odd)).body.code).toBe('NOT_WORKING');
      expect(
        (await book(new Date(Date.now() - HOUR).toISOString())).body.code,
      ).toBe('WRONG_TIME');
    });

    it('keeps the first change when two people move the same visit', async () => {
      const { doctor, reception } = await makeClinic();
      const { cookie } = await makePatient();
      const { body } = await send(
        '/appointments',
        { doctorId: doctor.id, startsAt: tomorrow(9) },
        cookie,
      );
      const move = (hour: number, who: string) =>
        send(
          `/appointments/${body.id}/reschedule`,
          {
            doctorId: doctor.id,
            startsAt: tomorrow(hour),
            version: body.version,
          },
          who,
        );
      const answers = await Promise.all([
        move(11, cookie),
        move(12, reception),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      const winner = answers.find(({ status }) => status === 200)!;
      const saved = await prisma.appointment.findUniqueOrThrow({
        where: { id: body.id },
      });
      expect(saved.startsAt.toISOString()).toBe(winner.body.startsAt);
    });
  });

  describe('leave', () => {
    it('leaves no active visit inside it, whoever comes first', async () => {
      const { doctor, doctorCookie } = await makeClinic();
      const patients = await Promise.all(
        Array.from({ length: 6 }, makePatient),
      );
      const leave = { startsAt: tomorrow(8), endsAt: tomorrow(14) };
      const book = (index: number) =>
        send(
          '/appointments',
          { doctorId: doctor.id, startsAt: tomorrow(8 + index) },
          patients[index].cookie,
        );
      await Promise.all([
        book(0),
        book(1),
        book(2),
        send(`/doctors/${doctor.id}/leaves`, leave, doctorCookie),
        book(3),
        book(4),
        book(5),
      ]);
      const active = await prisma.appointment.count({
        where: { doctorId: doctor.id, status: { not: 'NEEDS_RESCHEDULE' } },
      });
      expect(active).toBe(0);
    });

    it('tells every affected patient, who can then choose a new time', async () => {
      const { doctor, doctorCookie } = await makeClinic();
      const { cookie } = await makePatient();
      const { body } = await send(
        '/appointments',
        { doctorId: doctor.id, startsAt: tomorrow(9) },
        cookie,
      );
      const res = await send(
        `/doctors/${doctor.id}/leaves`,
        { startsAt: tomorrow(8), endsAt: tomorrow(10) },
        doctorCookie,
      );
      expect(res.body.affected).toBe(1);

      const messages = await get('/notifications', cookie);
      expect(messages.body.items[0]).toMatchObject({
        title: 'Please choose a new time',
        link: `/portal/book?move=${body.id}`,
      });
      const moved = await send(
        `/appointments/${body.id}/reschedule`,
        {
          doctorId: doctor.id,
          startsAt: tomorrow(15),
          version: body.version + 1,
        },
        cookie,
      );
      expect(moved.body.status).toBe('BOOKED');
    });

    it("cannot be added to another doctor's plan", async () => {
      const [one, two] = await Promise.all([makeClinic(), makeClinic()]);
      const res = await send(
        `/doctors/${one.doctor.id}/leaves`,
        { startsAt: tomorrow(8), endsAt: tomorrow(9) },
        two.doctorCookie,
      );
      expect(res.status).toBe(403);
    });
  });

  it('refuses working hours that overlap in another branch', async () => {
    const [one, two] = await Promise.all([makeClinic(), makeClinic()]);
    const res = await send(
      `/doctors/${one.doctor.id}/schedules`,
      {
        branchId: two.branch.id,
        weekday: 1,
        startMinute: 600,
        endMinute: 660,
        slotMinutes: 15,
      },
      one.doctorCookie,
    );
    expect(res.body.code).toBe('HOURS_OVERLAP');
  });

  describe('queue', () => {
    /** Visits of today, written directly because their time may have passed. */
    const fill = async (count: number) => {
      const clinic = await makeClinic();
      const patients = await Promise.all(
        Array.from({ length: count }, makePatient),
      );
      const midnight = new Date(
        new Date().toISOString().slice(0, 10),
      ).getTime();
      const visits = await Promise.all(
        patients.map(({ patient }, index) =>
          prisma.appointment.create({
            data: {
              patientId: patient.id,
              doctorId: clinic.doctor.id,
              branchId: clinic.branch.id,
              startsAt: new Date(midnight + index * 30 * 60_000),
              endsAt: new Date(midnight + (index + 1) * 30 * 60_000),
              serial: index + 1,
              status: 'CHECKED_IN',
            },
          }),
        ),
      );
      const queue = { doctorId: clinic.doctor.id, branchId: clinic.branch.id };
      const callNext = (currentId: string | null, cookie = clinic.reception) =>
        send('/queue/call-next', { ...queue, currentId }, cookie);
      return { ...clinic, patients, visits, queue, callNext };
    };
    const statuses = (visits: { id: string }[]) =>
      Promise.all(
        visits.map(
          async ({ id }) =>
            (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
              .status,
        ),
      );

    it('skips nobody when "Call next" is pressed twice', async () => {
      const { visits, callNext, doctorCookie } = await fill(3);
      await callNext(null);
      const answers = await Promise.all([
        callNext(visits[0].id),
        callNext(visits[0].id, doctorCookie),
      ]);
      expect(answers.map(({ body }) => body.currentId)).toEqual([
        visits[1].id,
        visits[1].id,
      ]);
      expect(await statuses(visits)).toEqual([
        'COMPLETED',
        'IN_CONSULTATION',
        'CHECKED_IN',
      ]);
    });

    it('shows the patient their place and warns them once when almost next', async () => {
      const { patients, visits, callNext } = await fill(5);
      const last = patients[4];
      await callNext(null);
      const place = await get('/queue/mine', last.cookie);
      expect(place.body[0]).toMatchObject({
        serial: 5,
        nowSeeing: 1,
        ahead: 3,
      });
      expect(place.text).not.toContain(patients[1].patient.fullName);

      await callNext(visits[0].id);
      await callNext(visits[1].id);
      const { body } = await get('/notifications', last.cookie);
      const titles = (body.items as { title: string }[]).map(
        ({ title }) => title,
      );
      expect(titles).toEqual(['You are almost next']);
    });

    it('sees a skipped patient right after the current one when they return', async () => {
      const { visits, callNext, reception } = await fill(4);
      await callNext(null);
      const act = async (id: string, action: string) => {
        const { version } = await prisma.appointment.findUniqueOrThrow({
          where: { id },
        });
        return send(`/queue/${id}/${action}`, { version }, reception);
      };
      await act(visits[0].id, 'skip');
      await callNext(null);
      const back = await act(visits[0].id, 'return');
      expect(back.body.waitingIds[0]).toBe(visits[0].id);
      const next = await callNext(visits[1].id);
      expect(next.body.currentId).toBe(visits[0].id);
    });

    it('is closed to another branch, another doctor and patients', async () => {
      const [one, two] = await Promise.all([fill(1), makeClinic()]);
      const path = `/queue?doctorId=${one.queue.doctorId}&branchId=${one.queue.branchId}`;
      expect((await get(path, two.reception)).status).toBe(403);
      expect((await get(path, two.doctorCookie)).status).toBe(403);
      expect((await get(path, one.patients[0].cookie)).status).toBe(403);
    });

    it('shows a note only to the doctor who wrote it', async () => {
      const { visits, patients, callNext, doctorCookie, reception } =
        await fill(1);
      await callNext(null);
      const { version } = await prisma.appointment.findUniqueOrThrow({
        where: { id: visits[0].id },
      });
      const done = await send(
        `/queue/${visits[0].id}/complete`,
        { version, note: 'private words' },
        doctorCookie,
      );
      expect(done.text).toContain('private words');
      const patientId = patients[0].patient.id;
      expect(
        (await get(`/patients/${patientId}`, doctorCookie)).text,
      ).toContain('private words');
      const seen = await get(`/patients/${patientId}`, reception);
      expect(seen.status).toBe(200);
      expect(seen.text).not.toContain('private words');
    });
  });

  describe('patients', () => {
    it("hides other people's visits and records", async () => {
      const { doctor, doctorCookie } = await makeClinic();
      const [a, b] = await Promise.all([makePatient(), makePatient()]);
      const { body } = await send(
        '/appointments',
        { doctorId: doctor.id, startsAt: tomorrow(9) },
        a.cookie,
      );
      const other = await send(
        `/appointments/${body.id}/cancel`,
        { version: 1 },
        b.cookie,
      );
      expect(other.status).toBe(404);
      expect((await get(`/patients/${a.patient.id}`, b.cookie)).status).toBe(
        403,
      );
      expect(
        (await get(`/patients/${b.patient.id}`, doctorCookie)).status,
      ).toBe(404);
    });

    it('warns about a similar record, and links a login with its visits', async () => {
      const { doctor, reception } = await makeClinic();
      const online = await makePatient();
      await send(
        '/appointments',
        { doctorId: doctor.id, startsAt: tomorrow(9) },
        online.cookie,
      );
      const person = {
        fullName: 'Rahim Old',
        phone: `0199${counter}`,
        dateOfBirth: '1970-05-05',
        sex: 'MALE',
      };
      const old = await send('/patients', person, reception);
      expect(old.status).toBe(201);
      const again = await send('/patients', person, reception);
      expect(again.body.code).toBe('POSSIBLE_DUPLICATE');

      const link = { email: online.user.email };
      expect(
        (await send(`/patients/${old.body.id}/link-login`, link, reception))
          .status,
      ).toBe(201);
      const mine = await get('/patients/me', online.cookie);
      expect(mine.body.patient.id).toBe(old.body.id);
      expect(
        (await get('/appointments/mine', online.cookie)).body,
      ).toHaveLength(1);
      expect(
        await prisma.patient.count({ where: { id: online.patient.id } }),
      ).toBe(0);
    });
  });

  describe('branding', () => {
    const png = Buffer.from('89504e470d0a1a0a0000', 'hex');

    it('is public to read, and only an Admin changes it', async () => {
      const [admin, patient] = await Promise.all([
        makeUser('ADMIN'),
        makePatient(),
      ]);
      const site = await get('/site', '');
      expect(site.status).toBe(200);
      const change = {
        name: 'New Name',
        tagline: '',
        preset: 'black-silver',
        colors: { accent: '#112233' },
        version: site.body.version,
      };
      expect(
        (await put('/settings/branding', patient.cookie).send(change)).status,
      ).toBe(403);
      expect(
        (await put('/settings/branding', admin.cookie).send(change)).status,
      ).toBe(200);
      expect(
        (await put('/settings/branding', admin.cookie).send(change)).status,
      ).toBe(409);
      expect((await get('/site', '')).body).toMatchObject({
        name: 'New Name',
        colors: { accent: '#112233' },
      });

      const unsafe = {
        ...change,
        version: change.version + 1,
        colors: { accent: 'red;}body{' },
      };
      expect(
        (await put('/settings/branding', admin.cookie).send(unsafe)).status,
      ).toBe(400);
    });

    it('checks an image by its content and size', async () => {
      const admin = await makeUser('ADMIN');
      const upload = (data: Buffer) =>
        put('/settings/assets/logo', admin.cookie)
          .set('Content-Type', 'application/octet-stream')
          .send(data);
      expect((await upload(Buffer.from('<svg onload="x">'))).body.code).toBe(
        'WRONG_IMAGE',
      );
      expect(
        (await upload(Buffer.concat([png, Buffer.alloc(600_000)]))).status,
      ).toBe(413);
      const saved = await upload(png);
      expect(saved.status).toBe(200);
      const image = await get(
        (saved.body.assets.logo as string).replace('/api', ''),
        '',
      );
      expect(image.headers['content-type']).toBe('image/png');
      expect(image.headers['cache-control']).toContain('immutable');
    });
  });

  it("stores the exact moment, whatever the server's own time zone", async () => {
    const { user } = await makeUser('PATIENT');
    const createdAt = new Date('2026-12-29T00:00:00Z');
    await prisma.user.update({ where: { id: user.id }, data: { createdAt } });
    const [row] = await prisma.$queryRaw<{ seconds: number }[]>`
      SELECT extract(epoch FROM created_at)::int AS seconds
      FROM users WHERE id = ${user.id}::uuid`;
    expect(row.seconds).toBe(createdAt.getTime() / 1000);
  });

  it('counts the dashboard for the own branch only', async () => {
    const { doctor, doctorCookie, reception, branch } = await makeClinic();
    const other = await makeClinic();
    const { patient } = await makePatient();
    const midnight = new Date(new Date().toISOString().slice(0, 10)).getTime();
    await prisma.appointment.create({
      data: {
        patientId: patient.id,
        doctorId: doctor.id,
        branchId: branch.id,
        serial: 1,
        status: 'COMPLETED',
        startsAt: new Date(midnight),
        endsAt: new Date(midnight + 1000),
      },
    });
    const own = await get('/dashboard', reception);
    expect(own.body.days).toHaveLength(7);
    expect(own.body.days[6]).toMatchObject({
      date: own.body.today,
      seen: 1,
      missed: 0,
    });
    expect((await get('/dashboard', doctorCookie)).status).toBe(200);
    expect((await get('/dashboard', other.reception)).body.days[6].seen).toBe(
      0,
    );
  });

  it('does not count automatic refreshes as activity', async () => {
    const { user, cookie } = await makeUser('DOCTOR');
    const old = new Date(Date.now() - 10 * 60_000);
    await prisma.session.updateMany({
      where: { userId: user.id },
      data: { lastSeenAt: old },
    });
    const lastSeen = async () =>
      (await prisma.session.findFirstOrThrow({ where: { userId: user.id } }))
        .lastSeenAt;
    await get('/doctors', cookie).set('X-Background', '1');
    expect(await lastSeen()).toEqual(old);
    await get('/doctors', cookie);
    expect(await lastSeen()).not.toEqual(old);
  });
});
