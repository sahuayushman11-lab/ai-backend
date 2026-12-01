import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { dataStore } from '../src/services/dataStore.js';
import { runWeatherTool } from '../src/agents/tools/weatherTool.js';
import { runSupabaseResourcesTool } from '../src/agents/tools/supabaseResourcesTool.js';

const app = createApp();

describe('JANSAHAYAK AI — Backend E2E & Agentic Workflow Suite', () => {
  beforeEach(() => {
    dataStore.resetMemoryForTests();
    vi.restoreAllMocks();
  });

  async function registerAndGetToken(preferredLanguage: 'en' | 'hi' | 'hinglish' = 'en') {
    const res = await request(app).post('/api/auth/register').send({
      email: `citizen_${Math.random().toString(36).slice(2)}@example.com`,
      password: 'SecurePassword123!',
      fullName: 'Aarav Patel',
      preferredLanguage,
    });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, user: res.body.user };
  }

  it('Scenario 1: Auth — register, login, /me, duplicate check, and JWT protection', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      email: 'student.bhopal@example.com',
      password: 'StrongPassword123',
      fullName: 'Priya Verma',
      preferredLanguage: 'en',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toBeTruthy();

    const dup = await request(app).post('/api/auth/register').send({
      email: 'student.bhopal@example.com',
      password: 'StrongPassword123',
      fullName: 'Priya Verma',
    });
    expect(dup.status).toBe(409);

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'student.bhopal@example.com',
      password: 'StrongPassword123',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeTruthy();

    const meUnauth = await request(app).get('/api/auth/me');
    expect(meUnauth.status).toBe(401);

    const meAuth = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.token}`);
    expect(meAuth.status).toBe(200);
    expect(meAuth.body.user.email).toBe('student.bhopal@example.com');
  });

  it('Scenario 2: Education Assistant E2E — MP Scholarship planning, tool execution, source verification', async () => {
    const { token } = await registerAndGetToken('en');

    const startRes = await request(app)
      .post('/api/agent/start')
      .set('Authorization', `Bearer ${token}`)
      .send({
        goal: 'I am a student from Madhya Pradesh. Help me find scholarships.',
        category: 'education',
      });

    expect(startRes.status).toBe(201);
    expect(startRes.body.session.status).toBe('completed');
    expect(startRes.body.events.length).toBeGreaterThanOrEqual(7);
    expect(startRes.body.finalResponse.actionPlan.length).toBeGreaterThanOrEqual(4);
    expect(startRes.body.finalResponse.officialLinks.length).toBeGreaterThanOrEqual(2);
    expect(
      startRes.body.finalResponse.officialLinks.some((l: { url: string }) =>
        l.url.includes('scholarshipportal.mp.nic.in')
      )
    ).toBe(true);
    expect(startRes.body.finalResponse.disclaimer).toContain('official');
  });

  it('Scenario 3: Civic Services E2E — MP e-District & Samagra guidance in Hindi', async () => {
    const { token } = await registerAndGetToken('hi');

    const res = await request(app)
      .post('/api/agent/start')
      .set('Authorization', `Bearer ${token}`)
      .send({
        goal: 'भोपाल में आय और मूल निवासी प्रमाण पत्र के लिए आवेदन कैसे करें?',
        category: 'civic_services',
        language: 'hi',
      });

    expect(res.status).toBe(201);
    expect(res.body.finalResponse.language).toBe('hi');
    expect(
      res.body.finalResponse.officialLinks.some((l: { url: string }) => l.url.includes('mpedistrict.gov.in'))
    ).toBe(true);
    // Official URLs must never be translated
    for (const link of res.body.finalResponse.officialLinks) {
      expect(link.url).toMatch(/^https?:\/\//);
    }
  });

  it('Scenario 4: Human Approval Workflow — high-risk auto-submit pauses until backend approval', async () => {
    const { token } = await registerAndGetToken('en');

    const startRes = await request(app)
      .post('/api/agent/start')
      .set('Authorization', `Bearer ${token}`)
      .send({
        goal: 'Submit my scholarship application automatically on my behalf now.',
        category: 'education',
      });

    expect(startRes.status).toBe(201);
    expect(startRes.body.session.status).toBe('waiting_for_approval');
    expect(startRes.body.finalResponse.requiresApproval).toBe(true);
    const approvalId = startRes.body.approvalRequestId as string;
    expect(approvalId).toBeTruthy();

    // Continuing before approval must fail with 409 conflict
    const prematureContinue = await request(app)
      .post(`/api/agent/session/${startRes.body.session.id}/continue`)
      .set('Authorization', `Bearer ${token}`)
      .send({ approvalId });
    expect(prematureContinue.status).toBe(409);

    // Backend approves request
    const approveRes = await request(app)
      .post(`/api/approvals/${approvalId}/approve`)
      .set('Authorization', `Bearer ${token}`);
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.approval.approval_status).toBe('approved');

    // Now continue session completes safely
    const continueRes = await request(app)
      .post(`/api/agent/session/${startRes.body.session.id}/continue`)
      .set('Authorization', `Bearer ${token}`)
      .send({ approvalId });
    expect(continueRes.status).toBe(200);
    expect(continueRes.body.session.status).toBe('completed');
    expect(continueRes.body.finalResponse.disclaimer).toContain('never submits');
  });

  it('Scenario 5: Approval Rejection safely aborts high-risk flow', async () => {
    const { token } = await registerAndGetToken('en');

    const startRes = await request(app)
      .post('/api/agent/start')
      .set('Authorization', `Bearer ${token}`)
      .send({
        goal: 'Auto submit my personal Aadhaar details to an external portal',
      });

    const approvalId = startRes.body.approvalRequestId as string;
    const rejectRes = await request(app)
      .post(`/api/approvals/${approvalId}/reject`)
      .set('Authorization', `Bearer ${token}`);
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.approval.approval_status).toBe('rejected');

    const continueRes = await request(app)
      .post(`/api/agent/session/${startRes.body.session.id}/continue`)
      .set('Authorization', `Bearer ${token}`)
      .send({ approvalId });
    expect(continueRes.status).toBe(200);
    expect(continueRes.body.session.status).toBe('rejected');
  });

  it('Scenario 6: Context Clarification pause & resume for ultra-short ambiguous goals', async () => {
    const { token } = await registerAndGetToken('hinglish');

    const startRes = await request(app)
      .post('/api/agent/start')
      .set('Authorization', `Bearer ${token}`)
      .send({
        goal: 'Scholarship chahiye',
        language: 'hinglish',
      });

    expect(startRes.status).toBe(201);
    expect(startRes.body.session.status).toBe('waiting_for_context');
    expect(startRes.body.finalResponse.clarificationQuestions.length).toBeGreaterThan(0);

    const continueRes = await request(app)
      .post(`/api/agent/session/${startRes.body.session.id}/continue`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        answer: 'Indore, Class 12 Science student',
        contextUpdates: { district: 'Indore', educationLevel: 'Class 12' },
      });

    expect(continueRes.status).toBe(200);
    expect(continueRes.body.session.status).toBe('completed');
  });

  it('Scenario 7: Database Resource Query & Save Resource + Dashboard Impact Telemetry', async () => {
    const { token } = await registerAndGetToken('en');

    const dbOut = await runSupabaseResourcesTool({
      category: 'education',
      state: 'Madhya Pradesh',
    });
    expect(dbOut.status).toBe('success');
    expect(dbOut.totalFound).toBeGreaterThanOrEqual(2);

    const listRes = await request(app).get('/api/resources?category=civic_services');
    expect(listRes.status).toBe(200);
    const firstId = listRes.body.resources[0].id as string;

    const saveRes = await request(app)
      .post('/api/resources/save')
      .set('Authorization', `Bearer ${token}`)
      .send({ resourceId: firstId });
    expect(saveRes.status).toBe(201);

    const summaryRes = await request(app)
      .get('/api/dashboard/summary')
      .set('Authorization', `Bearer ${token}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.savedResources.length).toBe(1);
    expect(summaryRes.body.impact.measured.usersAssisted).toBeGreaterThanOrEqual(1);
    expect(summaryRes.body.impact.pilotTargets.targetDistrictsInMP).toBe(55);
  });

  it('Scenario 8: Tool Error Handling (Open-Meteo network failure handled honestly) & SSE Replay', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Simulated network timeout'));
    const weatherOut = await runWeatherTool({ location: 'Bhopal' });
    expect(weatherOut.status).toBe('failed');
    expect(weatherOut.error).toContain('Simulated network timeout');

    // Verify SSE endpoint streams real formatted events for an existing session
    const { token } = await registerAndGetToken('en');
    const startRes = await request(app)
      .post('/api/agent/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ goal: 'Find MP Scholarship Portal details for Bhopal student' });

    const ssePromise = new Promise<string>((resolve, reject) => {
      const req = request(app)
        .get(`/api/agent/session/${startRes.body.session.id}/events`)
        .set('Authorization', `Bearer ${token}`)
        .buffer(false)
        .parse((res, cb) => {
          let raw = '';
          res.on('data', (chunk: Buffer) => {
            raw += chunk.toString('utf8');
            if (raw.includes('event: stream_end')) {
              resolve(raw);
            }
          });
          res.on('error', reject);
          cb(null, raw);
        });
      req.end(() => undefined);
    });

    const ssePayload = await ssePromise;
    expect(ssePayload).toContain('event: agent_step');
    expect(ssePayload).toContain('GENERATING PERSONALIZED PLAN');
  });
});
