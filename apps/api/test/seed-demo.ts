import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedSyntheticEmulator } from './seed';

const API_BASE_URL = process.env.API_BASE_URL ?? 'http://localhost:3001';
const AUTH_EMULATOR_HOST =
  process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';
const TENANT_ID = 'ten-alpha';
const DEMO_PASSWORD = 'LocalTestPassword123!';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH';

type ApiErrorBody = {
  error?: { code?: string; message?: string };
};

type BranchResponse = { branch: { branchId: string } };
type PlanResponse = { plan: { planId: string } };
type CustomerResponse = { customer: { customerId: string } };
type EnrollResponse = {
  membership: { membershipId: string };
  invoice: { invoiceId: string; balanceDueMinor: number } | null;
};

async function signIn(email: string): Promise<string> {
  const res = await fetch(
    `http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: DEMO_PASSWORD,
        returnSecureToken: true,
      }),
    }
  );
  if (!res.ok) {
    throw new Error(`Emulator sign-in failed for ${email} (${res.status})`);
  }
  const body = (await res.json()) as { idToken: string };
  return body.idToken;
}

async function api<T>(
  method: HttpMethod,
  path: string,
  token: string,
  body?: Record<string, unknown>,
  idempotencyKey?: string
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = (await res.json().catch(() => null)) as
    (T & ApiErrorBody) | null;
  if (!res.ok) {
    const err = payload?.error;
    throw new Error(
      `${method} ${path} failed (${res.status}) ${err?.code ?? ''}: ${err?.message ?? 'unknown error'}`
    );
  }
  return payload as T;
}

export async function seedDemoData(): Promise<void> {
  await seedSyntheticEmulator();

  const adminToken = await signIn('admin@synthetic.example');
  const ownerToken = await signIn('owner-a@synthetic.example');

  await api(
    'PUT',
    `/v1/platform/tenants/${TENANT_ID}/subscription`,
    adminToken,
    { planCode: 'pro', status: 'active', enabledProducts: ['gym'] }
  );

  const downtown = await api<BranchResponse>(
    'POST',
    `/v1/tenants/${TENANT_ID}/branches`,
    ownerToken,
    {
      name: 'Downtown Flagship',
      code: 'downtown-dxb',
      location: 'Sheikh Zayed Road, Dubai',
      managerName: 'Fatima Al Mansoori',
      phone: '+971 4 555 0100',
      timezone: 'Asia/Dubai',
      currency: 'AED',
      locale: 'en-AE',
    },
    'demo-branch-downtown'
  );
  const marina = await api<BranchResponse>(
    'POST',
    `/v1/tenants/${TENANT_ID}/branches`,
    ownerToken,
    {
      name: 'Marina Studio',
      code: 'marina-dxb',
      location: 'Dubai Marina Walk 12',
      managerName: 'Karim Haddad',
      phone: '+971 4 555 0200',
      timezone: 'Asia/Dubai',
      currency: 'AED',
      locale: 'en-AE',
    },
    'demo-branch-marina'
  );
  const downtownId = downtown.branch.branchId;
  const marinaId = marina.branch.branchId;

  const monthly = await api<PlanResponse>(
    'POST',
    `/v1/tenants/${TENANT_ID}/gym/plans`,
    ownerToken,
    {
      branchId: downtownId,
      name: 'Monthly Standard',
      category: 'Standard',
      description: 'Floor access during standard hours',
      durationMonths: 1,
      priceMinor: 20000,
      features: ['Floor access', 'Locker room'],
    },
    'demo-plan-monthly'
  );
  const quarterly = await api<PlanResponse>(
    'POST',
    `/v1/tenants/${TENANT_ID}/gym/plans`,
    ownerToken,
    {
      branchId: downtownId,
      name: 'Quarterly Gold',
      category: 'Premium',
      description: '24/7 access with group classes',
      durationMonths: 3,
      priceMinor: 54000,
      features: ['24/7 access', 'Group classes', 'Locker included'],
    },
    'demo-plan-quarterly'
  );
  await api<PlanResponse>(
    'POST',
    `/v1/tenants/${TENANT_ID}/gym/plans`,
    ownerToken,
    {
      branchId: marinaId,
      name: 'Marina Monthly',
      category: 'Standard',
      durationMonths: 1,
      priceMinor: 18000,
      features: ['Floor access'],
    },
    'demo-plan-marina-monthly'
  );

  const createCustomer = (
    key: string,
    branchId: string,
    fullName: string,
    phone: string,
    email?: string
  ) =>
    api<CustomerResponse>(
      'POST',
      `/v1/tenants/${TENANT_ID}/customers`,
      ownerToken,
      { branchId, fullName, phone, ...(email ? { email } : {}) },
      key
    );

  const aisha = await createCustomer(
    'demo-cust-aisha',
    downtownId,
    'Aisha Rahman',
    '+971501110001',
    'aisha.rahman@example.com'
  );
  const omar = await createCustomer(
    'demo-cust-omar',
    downtownId,
    'Omar Khalid',
    '+971501110002'
  );
  const layla = await createCustomer(
    'demo-cust-layla',
    downtownId,
    'Layla Hassan',
    '+971501110003',
    'layla.hassan@example.com'
  );
  const yusuf = await createCustomer(
    'demo-cust-yusuf',
    downtownId,
    'Yusuf Ibrahim',
    '+971501110004'
  );
  await createCustomer(
    'demo-cust-noor',
    marinaId,
    'Noor Saleh',
    '+971501110005'
  );

  await api(
    'PATCH',
    `/v1/tenants/${TENANT_ID}/gym/customers/${aisha.customer.customerId}/profile`,
    ownerToken,
    {
      memberCode: 'GYM-001',
      fitnessGoal: 'Strength & conditioning',
      emergencyContactName: 'Sara Rahman',
      emergencyContactPhone: '+971501119999',
    }
  );

  await api<EnrollResponse>(
    'POST',
    `/v1/tenants/${TENANT_ID}/gym/memberships/enroll-and-bill`,
    ownerToken,
    {
      customerId: aisha.customer.customerId,
      planId: quarterly.plan.planId,
      initialPayment: { amountMinor: 54000, method: 'cash' },
    },
    'demo-enroll-aisha'
  );

  await api<EnrollResponse>(
    'POST',
    `/v1/tenants/${TENANT_ID}/gym/memberships/enroll-and-bill`,
    ownerToken,
    {
      customerId: omar.customer.customerId,
      planId: monthly.plan.planId,
      initialPayment: { amountMinor: 10000, method: 'card' },
    },
    'demo-enroll-omar'
  );

  await api<EnrollResponse>(
    'POST',
    `/v1/tenants/${TENANT_ID}/gym/memberships/enroll-and-bill`,
    ownerToken,
    {
      customerId: layla.customer.customerId,
      planId: monthly.plan.planId,
      unpaidActivationReason: 'Approved 7-day invoice terms',
    },
    'demo-enroll-layla'
  );

  await api(
    'POST',
    `/v1/tenants/${TENANT_ID}/billing/payments`,
    ownerToken,
    {
      customerId: layla.customer.customerId,
      amountMinor: 25000,
      method: 'upi',
      notes: 'Advance deposit toward future renewals',
    },
    'demo-payment-layla-credit'
  );

  await api<EnrollResponse>(
    'POST',
    `/v1/tenants/${TENANT_ID}/gym/memberships/enroll-and-bill`,
    ownerToken,
    {
      customerId: yusuf.customer.customerId,
      planId: monthly.plan.planId,
      complimentary: true,
      complimentaryReason: 'Staff benefit',
    },
    'demo-enroll-yusuf'
  );

  await api('PUT', `/v1/tenants/${TENANT_ID}/website`, ownerToken, {
    customDomain: 'alpha-athletics.example.com',
    branding: {
      displayName: 'Alpha Athletics',
      tagline: 'Strength, conditioning, and coached training across Dubai',
      description:
        'Alpha Athletics pairs competition-grade lifting floors with structured small-group coaching and recovery amenities across Downtown and Dubai Marina.',
      primaryColor: '#0f172a',
      accentColor: '#059669',
    },
    contact: {
      showEmail: true,
      email: 'frontdesk@alpha-athletics.example',
      showPhone: true,
      phone: '+971 4 555 0100',
      showWhatsapp: true,
      whatsappNumber: '+971 50 555 0199',
      showAddress: true,
      address: 'Downtown Boulevard Tower 2, Dubai, UAE',
      inquiryCtaLabel: 'Book a Free Gym Tour',
    },
    visibility: {
      showBranches: true,
      showBranchPhone: true,
      showBranchHours: true,
      showPricing: true,
      showInquiryForm: true,
    },
    seo: {
      metaTitle: 'Alpha Athletics — Strength & Conditioning Gyms in Dubai',
      metaDescription:
        'Explore Alpha Athletics branches in Downtown Dubai and Dubai Marina. View membership plans, facilities, hours, and book a trial visit.',
    },
    highlights: [
      {
        title: 'Competition-Grade Free Weights',
        description:
          'Calibrated Olympic platforms, Eleiko bars, and dedicated turf lanes in every branch.',
      },
      {
        title: 'Certified Performance Coaches',
        description:
          'Structured strength cycles, mobility clinics, and 1-on-1 personal training.',
      },
      {
        title: 'Flexible Multi-Branch Plans',
        description:
          'Transparent monthly and quarterly memberships with clear renewal reminders.',
      },
    ],
    branchOverrides: {
      [downtownId]: {
        visible: true,
        publicDescription:
          'Our 14,000 sq ft flagship club with Olympic lifting platforms, recovery sauna, and member lounge.',
        businessHours: 'Mon–Sat 5:30 AM – 11:00 PM · Sun 7:00 AM – 9:00 PM',
        publicPhone: '+971 4 555 0100',
        publicAddress: 'Downtown Boulevard Tower 2, Dubai',
        mapUrl: 'https://maps.google.com/?q=Downtown+Dubai',
      },
      [marinaId]: {
        visible: true,
        publicDescription:
          'Waterfront functional training studio specializing in strength conditioning and morning group classes.',
        businessHours: 'Mon–Sat 6:00 AM – 10:00 PM · Sun 8:00 AM – 8:00 PM',
        publicPhone: '+971 4 555 0200',
        publicAddress: 'Marina Walk Promenade, Dubai',
        mapUrl: 'https://maps.google.com/?q=Dubai+Marina',
      },
    },
    productSections: {
      gym: {
        showPlans: true,
        showPrices: true,
        headline:
          'Purpose-built lifting floors, turf zones, and coached classes',
        facilities: [
          'Olympic Lifting Platforms',
          'Functional Turf & Sled Lane',
          'Cardio Performance Deck',
          'Recovery Sauna & Cold Plunge',
          'Private Shower Suites',
        ],
        services: [
          '1-on-1 Personal Training',
          'Strength & Conditioning Classes',
          'Body Composition Assessment',
          'Mobility & Recovery Sessions',
        ],
      },
    },
  });

  const mediaFixturesDir = join(__dirname, 'fixtures', 'demo-gym-media');
  const mediaSlots = ['hero', 'gallery_1', 'gallery_2', 'gallery_3'] as const;
  for (const slot of mediaSlots) {
    const bytes = readFileSync(join(mediaFixturesDir, `${slot}.jpg`));
    const uploadRes = await fetch(
      `${API_BASE_URL}/v1/tenants/${TENANT_ID}/website/media/${slot}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'image/jpeg',
        },
        body: bytes,
      }
    );
    if (!uploadRes.ok) {
      throw new Error(
        `PUT website media ${slot} failed (${uploadRes.status}): ${await uploadRes.text()}`
      );
    }
  }

  await api('POST', `/v1/tenants/${TENANT_ID}/website/publish`, ownerToken);

  await api('POST', `/v1/tenants/${TENANT_ID}/inquiries`, ownerToken, {
    source: 'walk_in',
    branchId: downtownId,
    fullName: 'Nadia Al-Mansoor',
    phone: '+971501112233',
    email: 'nadia.prospect@synthetic.example',
    interestedService: 'Quarterly Gold (3 mo)',
    followUpDate: '2026-12-20',
    notes: 'Toured Downtown flagship; wants morning personal training intro.',
  });

  await api('POST', `/v1/tenants/${TENANT_ID}/inquiries`, ownerToken, {
    source: 'phone',
    branchId: marinaId,
    fullName: 'Rami Khoury',
    phone: '+971504445566',
    interestedService: 'Marina Monthly (1 mo)',
    followUpDate: '2026-12-22',
    notes: 'Called asking about evening class schedule.',
  });

  await fetch(`${API_BASE_URL}/v1/public/sites/alpha-athletics/inquiries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: downtownId,
      fullName: 'Maya Patel',
      phone: '+971507778899',
      email: 'maya.patel@synthetic.example',
      interestedService: 'Monthly Standard (1 mo)',
      message: 'Interested in booking a weekend gym tour.',
      submittedAfterMs: 3200,
    }),
  });

  await fetch(`${API_BASE_URL}/v1/public/platform/inquiries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: 'demo_request',
      fullName: 'Samir Haddad',
      businessName: 'Summit Barbell Clubs',
      email: 'samir@summitbarbell.example',
      phone: '+971 50 900 1122',
      branchCount: 3,
      message:
        'Looking for multi-branch membership billing and historical data migration for 3 studios.',
      submittedAfterMs: 4100,
    }),
  });
}

if (require.main === module) {
  seedDemoData()
    .then(() => {
      process.stdout.write(
        'Demo data seeded for ten-alpha. Sign in as owner-a@synthetic.example with LocalTestPassword123!\n'
      );
    })
    .catch((error: unknown) => {
      process.stderr.write(
        `${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exitCode = 1;
    });
}
