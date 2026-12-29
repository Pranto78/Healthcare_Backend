import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { Roles } from '../src/common/auth.decorators.js';
import { AuditService } from '../src/common/audit/audit.service.js';
import { sha256 } from '../src/common/crypto.js';
import { Role } from '../src/generated/prisma/client.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'correct horse 1';
const ROLES = Object.values(Role);

/** One route per role. The real screens for most roles come in later parts. */
@Controller('only')
class OnlyController {
  @Get('admin') @Roles('ADMIN') admin() {}
  @Get('receptionist') @Roles('RECEPTIONIST') receptionist() {}
  @Get('doctor') @Roles('DOCTOR') doctor() {}
  @Get('lab_technician') @Roles('LAB_TECHNICIAN') technician() {}
  @Get('lab_reviewer') @Roles('LAB_REVIEWER') reviewer() {}
  @Get('patient') @Roles('PATIENT') patient() {}
}

describe('Login, roles and audit (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let passwordHash: string;
  let counter = 0;

  const get = (path: string, cookie = '') =>
    request(app.getHttpServer()).get(`/api${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch',
    path: string,
    body?: object,
    cookie = '',
  ) => {
    const agent = request(app.getHttpServer());
    const url = `/api${path}`;
    return (method === 'post' ? agent.post(url) : agent.patch(url))
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);
  };
  const login = (email: string, password = PASSWORD) =>
    send('post', '/auth/login', { email, password });
  const cookieOf = (res: request.Response) =>
    String(res.headers['set-cookie']?.[0]).split(';')[0];
  const makeUser = (role: Role = 'PATIENT', extra = {}) =>
    prisma.user.create({
      data: {
        email: `user${++counter}@healthcare.test`,
        fullName: `User ${counter}`,
        role,
        passwordHash,
        ...extra,
      },
    });
  const makeLogin = async (role: Role = 'PATIENT', extra = {}) => {
    const user = await makeUser(role, extra);
    return { user, cookie: cookieOf(await login(user.email)) };
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [OnlyController],
    }).compile();
    app = module.createNestApplication({ logger: false });
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    passwordHash = await hashPassword(PASSWORD);
  });

  afterAll(() => app.close());

  describe('login', () => {
    it('sets a protected cookie and stores only its hash', async () => {
      const user = await makeUser();
      const res = await login(user.email.toUpperCase());
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ email: user.email, role: 'PATIENT' });
      expect(res.text).not.toContain('passwordHash');
      expect(res.headers['cache-control']).toBe('no-store');
      const header = String(res.headers['set-cookie']?.[0]);
      expect(header).toMatch(/HttpOnly/);
      expect(header).toMatch(/SameSite=Lax/);

      const token = cookieOf(res).split('=')[1];
      const [session] = await prisma.session.findMany({
        where: { userId: user.id },
      });
      expect(session.tokenHash).toBe(sha256(token));
    });

    it('gives one answer for wrong password, no account and account off', async () => {
      const user = await makeUser();
      const off = await makeUser('DOCTOR', { active: false });
      const answers = await Promise.all([
        login(user.email, 'wrong password'),
        login('nobody@healthcare.test'),
        login(off.email),
      ]);
      const bodies = answers.map((res) => ({ ...res.body, requestId: '' }));
      expect(bodies[0]).toMatchObject({ statusCode: 401, code: 'WRONG_LOGIN' });
      expect(bodies[1]).toEqual(bodies[0]);
      expect(bodies[2]).toEqual(bodies[0]);
    });

    it('stops guessing after 10 attempts, even in parallel', async () => {
      const user = await makeUser();
      const answers = await Promise.all(
        Array.from({ length: 13 }, () => login(user.email, 'wrong password')),
      );
      const count = (status: number) =>
        answers.filter((res) => res.status === status).length;
      expect(count(401)).toBe(10);
      expect(count(429)).toBe(3);

      const correct = await login(user.email);
      expect(correct.status).toBe(429);
      expect(correct.body.code).toBe('TOO_MANY_ATTEMPTS');

      await prisma.rateLimit.updateMany({
        where: { key: sha256(`login:${user.email}`) },
        data: { expiresAt: new Date(0) },
      });
      expect((await login(user.email)).status).toBe(200);
    });
  });

  describe('session', () => {
    it('makes a copied cookie useless after logout', async () => {
      const { cookie } = await makeLogin();
      expect((await get('/auth/me', cookie)).status).toBe(200);
      const res = await send('post', '/auth/logout', undefined, cookie);
      expect(res.status).toBe(204);
      expect((await get('/auth/me', cookie)).status).toBe(401);
    });

    it('ends when idle, and staff time out sooner than patients', async () => {
      const minutesLeft = async (role: Role) => {
        const { user, cookie } = await makeLogin(role);
        const [session] = await prisma.session.findMany({
          where: { userId: user.id },
        });
        await prisma.session.update({
          where: { id: session.id },
          data: { expiresAt: new Date(Date.now() - 1) },
        });
        expect((await get('/auth/me', cookie)).status).toBe(401);
        return (session.expiresAt.getTime() - Date.now()) / 60_000;
      };
      expect(Math.round(await minutesLeft('DOCTOR'))).toBe(30);
      expect(Math.round(await minutesLeft('PATIENT'))).toBe(7 * 24 * 60);
    });

    it('is extended while the user is active', async () => {
      const { user, cookie } = await makeLogin('DOCTOR');
      await prisma.session.updateMany({
        where: { userId: user.id },
        data: {
          lastSeenAt: new Date(Date.now() - 5 * 60_000),
          expiresAt: new Date(Date.now() + 25 * 60_000),
        },
      });
      const res = await get('/auth/me', cookie);
      expect(cookieOf(res)).toBe(cookie);
      const session = await prisma.session.findFirstOrThrow({
        where: { userId: user.id },
      });
      const minutes = (session.expiresAt.getTime() - Date.now()) / 60_000;
      expect(Math.round(minutes)).toBe(30);
    });

    it('ends everywhere after a password change, except here', async () => {
      const { user, cookie } = await makeLogin();
      const phone = cookieOf(await login(user.email));
      const res = await send(
        'post',
        '/auth/change-password',
        { currentPassword: PASSWORD, newPassword: 'a brand new one' },
        cookie,
      );
      expect(res.status).toBe(200);
      expect((await get('/auth/me', cookie)).status).toBe(401);
      expect((await get('/auth/me', phone)).status).toBe(401);
      expect((await get('/auth/me', cookieOf(res))).status).toBe(200);
      expect((await login(user.email)).status).toBe(401);
      expect((await login(user.email, 'a brand new one')).status).toBe(200);
    });
  });

  describe('roles', () => {
    it.each(ROLES)('%s only enters its own routes', async (role) => {
      const { cookie } = await makeLogin(role);
      for (const other of ROLES) {
        const res = await get(`/only/${other.toLowerCase()}`, cookie);
        expect([other, res.status]).toEqual([
          other,
          other === role ? 200 : 403,
        ]);
      }
      for (const path of ['/users', '/audit-logs']) {
        const res = await get(path, cookie);
        expect([path, res.status]).toEqual([
          path,
          role === 'ADMIN' ? 200 : 403,
        ]);
      }
    });

    it('closes every route to visitors by default', async () => {
      for (const path of ['/only/admin', '/users', '/audit-logs', '/auth/me']) {
        expect((await get(path)).body.code).toBe('NOT_LOGGED_IN');
      }
    });
  });

  it('refuses changes that come from another site', async () => {
    const user = await makeUser();
    const body = { email: user.email, password: PASSWORD };
    const post = () => request(app.getHttpServer()).post('/api/auth/login');
    const other = await post().set('Origin', 'https://evil.example').send(body);
    const none = await post().send(body);
    const form = await post().set('Origin', ORIGIN).type('form').send(body);
    expect([other.status, none.status, form.status]).toEqual([403, 403, 415]);
  });

  describe('registration', () => {
    const person = () => ({
      fullName: 'New Patient',
      email: `new${++counter}@healthcare.test`,
      password: PASSWORD,
    });

    it('creates a patient and logs in', async () => {
      const res = await send('post', '/auth/register', person());
      expect(res.status).toBe(201);
      expect(res.body.role).toBe('PATIENT');
      expect((await get('/auth/me', cookieOf(res))).status).toBe(200);
    });

    it('cannot be used to become an Admin', async () => {
      const body = { ...person(), role: 'ADMIN' };
      expect((await send('post', '/auth/register', body)).status).toBe(400);
    });

    it('creates one account when sent twice at the same moment', async () => {
      const body = person();
      const answers = await Promise.all([
        send('post', '/auth/register', body),
        send('post', '/auth/register', {
          ...body,
          email: body.email.toUpperCase(),
        }),
      ]);
      expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
    });

    it('refuses a short password and one that bcrypt would cut', async () => {
      for (const password of ['short', 'আ'.repeat(30)]) {
        const res = await send('post', '/auth/register', {
          ...person(),
          password,
        });
        expect(res.body.code).toBe('VALIDATION_ERROR');
      }
    });
  });

  describe('Admin', () => {
    it('creates staff who must replace the temporary password first', async () => {
      const admin = await makeLogin('ADMIN');
      const branch = await prisma.branch.create({
        data: { name: `Branch ${++counter}`, address: 'Dhaka' },
      });
      const staff = {
        fullName: 'New Receptionist',
        email: `staff${++counter}@healthcare.test`,
        role: 'RECEPTIONIST',
        temporaryPassword: 'temporary 1',
      };
      const noBranch = await send('post', '/users', staff, admin.cookie);
      expect(noBranch.body.code).toBe('BRANCH_REQUIRED');

      const body = { ...staff, branchId: branch.id };
      const created = await send('post', '/users', body, admin.cookie);
      expect(created.status).toBe(201);
      expect(created.text).not.toMatch(/hash|temporary 1/i);

      const cookie = cookieOf(await login(staff.email, 'temporary 1'));
      const blocked = await get('/only/receptionist', cookie);
      expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      const changed = await send(
        'post',
        '/auth/change-password',
        { currentPassword: 'temporary 1', newPassword: 'my own password' },
        cookie,
      );
      const open = await get('/only/receptionist', cookieOf(changed));
      expect(open.status).toBe(200);
    });

    it('ends the sessions of an account that is turned off or reset', async () => {
      const admin = await makeLogin('ADMIN');
      const doctor = await makeLogin('DOCTOR');
      const path = `/users/${doctor.user.id}`;
      await send('patch', `${path}/status`, { active: false }, admin.cookie);
      expect((await get('/auth/me', doctor.cookie)).status).toBe(401);
      expect((await login(doctor.user.email)).status).toBe(401);

      await send('patch', `${path}/status`, { active: true }, admin.cookie);
      const cookie = cookieOf(await login(doctor.user.email));
      const body = { temporaryPassword: 'temporary 2' };
      await send('post', `${path}/temporary-password`, body, admin.cookie);
      expect((await get('/auth/me', cookie)).status).toBe(401);
    });

    it('cannot turn off their own account', async () => {
      const { user, cookie } = await makeLogin('ADMIN');
      const path = `/users/${user.id}/status`;
      const res = await send('patch', path, { active: false }, cookie);
      expect(res.body.code).toBe('OWN_ACCOUNT');
    });
  });

  describe('audit log', () => {
    it('records login, failure and logout without the password', async () => {
      const user = await makeUser();
      await login(user.email, 'wrong password');
      const cookie = cookieOf(await login(user.email));
      await send('post', '/auth/logout', undefined, cookie);

      const admin = await makeLogin('ADMIN');
      const res = await get('/audit-logs?pageSize=100', admin.cookie);
      const actions = (res.body.items as { entityId: string; action: string }[])
        .filter((row) => row.entityId === user.id)
        .map((row) => row.action);
      expect(actions).toEqual(['LOGOUT', 'LOGIN', 'LOGIN_FAILED']);
      expect(res.text).not.toContain('wrong password');
    });

    it('cannot be changed, not even with direct SQL', async () => {
      await makeLogin();
      const before = await prisma.auditLog.count();
      await expect(
        prisma.$executeRaw`UPDATE audit_logs SET action = 'X'`,
      ).rejects.toThrow(/cannot be changed/);
      await expect(prisma.$executeRaw`DELETE FROM audit_logs`).rejects.toThrow(
        /cannot be changed/,
      );
      await expect(prisma.$executeRaw`TRUNCATE audit_logs`).rejects.toThrow(
        /cannot be changed/,
      );
      expect(await prisma.auditLog.count()).toBe(before);
    });

    it('is saved together with the change, or neither is saved', async () => {
      const admin = await makeLogin('ADMIN');
      const doctor = await makeUser('DOCTOR');
      const create = vi
        .spyOn(app.get(AuditService), 'record')
        .mockRejectedValueOnce(new Error('audit failed'));
      const path = `/users/${doctor.id}/status`;
      const res = await send('patch', path, { active: false }, admin.cookie);
      create.mockRestore();
      expect(res.status).toBe(500);
      const after = await prisma.user.findUniqueOrThrow({
        where: { id: doctor.id },
      });
      expect(after.active).toBe(true);
    });
  });
});
