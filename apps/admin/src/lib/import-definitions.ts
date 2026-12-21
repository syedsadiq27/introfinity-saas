export type TenantImportTypeKey =
  | 'branches'
  | 'customers'
  | 'gym_plans'
  | 'gym_memberships'
  | 'gym_customer_membership_register'
  | 'historical_payments'
  | 'opening_balances';

export type ImportFieldDefinition = {
  key: string;
  label: string;
  required: boolean;
  description: string;
  aliases: string[];
};

export type TenantImportTypeDefinition = {
  key: TenantImportTypeKey;
  endpointGroup: 'core' | 'gym';
  title: string;
  category: 'Core Business' | 'Gym Module' | 'Financial Records';
  description: string;
  financialNotice?: string;
  requiredPermissions: string[];
  requiresGymProduct?: boolean;
  supportsDefaultBranch: boolean;
  supportsDefaultCountryCode: boolean;
  fields: ImportFieldDefinition[];
  sampleRows: string[][];
};

export const TENANT_IMPORT_DEFINITIONS: TenantImportTypeDefinition[] = [
  {
    key: 'branches',
    endpointGroup: 'core',
    title: 'Branches',
    category: 'Core Business',
    description:
      'Import business locations with timezone, ISO currency, locale defaults, and optional source external IDs.',
    requiredPermissions: ['tenant:branches:write'],
    supportsDefaultBranch: false,
    supportsDefaultCountryCode: true,
    fields: [
      {
        key: 'name',
        label: 'Branch Name',
        required: true,
        description: 'Human-readable branch display name',
        aliases: ['name', 'branch', 'branchname', 'locationname'],
      },
      {
        key: 'code',
        label: 'Branch Code',
        required: true,
        description: 'Unique lowercase code (letters, numbers, hyphens)',
        aliases: ['code', 'branchcode', 'slug'],
      },
      {
        key: 'timezone',
        label: 'Timezone',
        required: true,
        description: 'IANA timezone (e.g. Asia/Dubai, Asia/Kolkata, UTC)',
        aliases: ['timezone', 'tz'],
      },
      {
        key: 'currency',
        label: 'Currency',
        required: true,
        description: '3-letter ISO currency code (e.g. AED, INR, USD)',
        aliases: ['currency', 'currencycode'],
      },
      {
        key: 'locale',
        label: 'Locale',
        required: true,
        description: 'BCP-47 locale (e.g. en-AE, en-IN, en-US)',
        aliases: ['locale'],
      },
      {
        key: 'location',
        label: 'Address / Location',
        required: false,
        description: 'Street address or area',
        aliases: ['location', 'address'],
      },
      {
        key: 'managerName',
        label: 'Manager Name',
        required: false,
        description: 'Branch manager full name',
        aliases: ['managername', 'manager'],
      },
      {
        key: 'phone',
        label: 'Phone',
        required: false,
        description: 'Branch contact phone number',
        aliases: ['phone', 'mobile', 'contactphone'],
      },
      {
        key: 'externalId',
        label: 'External Record ID',
        required: false,
        description: 'Stable record ID from source system',
        aliases: ['externalid', 'legacyid', 'legacybranchid', 'sourceid'],
      },
      {
        key: 'createdAt',
        label: 'Created At (ISO)',
        required: false,
        description: 'Optional historical creation timestamp (ISO-8601)',
        aliases: ['createdat'],
      },
      {
        key: 'updatedAt',
        label: 'Updated At (ISO)',
        required: false,
        description: 'Optional historical update timestamp (ISO-8601)',
        aliases: ['updatedat'],
      },
    ],
    sampleRows: [
      [
        'Downtown Branch',
        'downtown-main',
        'Asia/Dubai',
        'AED',
        'en-AE',
        'Sheikh Zayed Rd',
        'Amina Khalid',
        '+971501234567',
        '',
        '',
        '',
      ],
    ],
  },
  {
    key: 'customers',
    endpointGroup: 'core',
    title: 'Customers',
    category: 'Core Business',
    description:
      'Import customer directory records with optional external IDs to disambiguate shared phone numbers and preserve historical metadata.',
    requiredPermissions: ['tenant:customers:write'],
    supportsDefaultBranch: true,
    supportsDefaultCountryCode: true,
    fields: [
      {
        key: 'branchName',
        label: 'Branch Name',
        required: false,
        description: 'Branch name or code (or select a default branch)',
        aliases: ['branchname', 'branch', 'location', 'branchcode'],
      },
      {
        key: 'fullName',
        label: 'Full Name',
        required: true,
        description: 'Customer full name',
        aliases: ['fullname', 'name', 'customername', 'membername'],
      },
      {
        key: 'phone',
        label: 'Phone',
        required: true,
        description: 'E.164 phone or national number with country code',
        aliases: ['phone', 'mobile', 'phonenumber', 'contact', 'whatsapp'],
      },
      {
        key: 'email',
        label: 'Email',
        required: false,
        description: 'Customer email address',
        aliases: ['email', 'emailaddress'],
      },
      {
        key: 'dateJoined',
        label: 'Date Joined',
        required: false,
        description: 'Original join date matching the selected date format',
        aliases: ['datejoined', 'joineddate', 'joindate', 'joined'],
      },
      {
        key: 'status',
        label: 'Status',
        required: false,
        description: 'active or archived (defaults to active)',
        aliases: ['status'],
      },
      {
        key: 'notes',
        label: 'Notes',
        required: false,
        description: 'General customer notes',
        aliases: ['notes', 'remarks'],
      },
      {
        key: 'externalId',
        label: 'External Record ID',
        required: false,
        description:
          'Stable source customer ID (allows distinct customers sharing a phone number)',
        aliases: ['externalid', 'legacyid', 'legacycustomerid', 'sourceid'],
      },
      {
        key: 'photoCrop',
        label: 'Photo Crop JSON',
        required: false,
        description:
          'Optional JSON crop box {"x":0,"y":0,"width":100,"height":100}',
        aliases: ['photocrop'],
      },
      {
        key: 'legacyHasImage',
        label: 'Has Legacy Photo',
        required: false,
        description:
          'true or false indicating source photo pending asset migration',
        aliases: ['legacyhasimage', 'hasimage'],
      },
      {
        key: 'createdAt',
        label: 'Created At (ISO)',
        required: false,
        description: 'Optional historical creation timestamp (ISO-8601)',
        aliases: ['createdat'],
      },
      {
        key: 'updatedAt',
        label: 'Updated At (ISO)',
        required: false,
        description: 'Optional historical update timestamp (ISO-8601)',
        aliases: ['updatedat'],
      },
      {
        key: 'archivedAt',
        label: 'Archived At (ISO)',
        required: false,
        description:
          'Optional archival timestamp for archived customers (ISO-8601)',
        aliases: ['archivedat', 'deletedat'],
      },
    ],
    sampleRows: [
      [
        'Downtown Flagship',
        'Rohan Mehta',
        '+971509876543',
        'rohan@example.com',
        '2026-01-15',
        'active',
        'Morning shift',
        '',
        '',
        '',
        '',
        '',
        '',
      ],
    ],
  },
  {
    key: 'gym_plans',
    endpointGroup: 'gym',
    title: 'Gym Membership Plans',
    category: 'Gym Module',
    description:
      'Import branch-scoped or all-branch gym membership plans with duration, pricing, and optional source external IDs.',
    requiredPermissions: ['gym:plans:write'],
    requiresGymProduct: true,
    supportsDefaultBranch: true,
    supportsDefaultCountryCode: false,
    fields: [
      {
        key: 'branchName',
        label: 'Branch Name',
        required: false,
        description: 'Leave blank for an all-branch plan (tenant-wide scope)',
        aliases: ['branchname', 'branch', 'branchcode'],
      },
      {
        key: 'name',
        label: 'Plan Name',
        required: true,
        description: 'Unique plan name within the target branch/scope',
        aliases: ['name', 'planname', 'plan', 'title'],
      },
      {
        key: 'durationMonths',
        label: 'Duration (Months)',
        required: true,
        description: 'Whole number of months (1–120)',
        aliases: ['durationmonths', 'duration', 'months'],
      },
      {
        key: 'price',
        label: 'Price',
        required: true,
        description: 'Decimal price in major currency units (e.g. 299.00)',
        aliases: ['price', 'amount', 'fee', 'rate'],
      },
      {
        key: 'currency',
        label: 'Currency',
        required: false,
        description: 'Defaults to branch currency if omitted',
        aliases: ['currency', 'currencycode'],
      },
      {
        key: 'category',
        label: 'Category',
        required: false,
        description: 'Optional plan category (e.g. Strength, Cardio)',
        aliases: ['category', 'type'],
      },
      {
        key: 'description',
        label: 'Description',
        required: false,
        description: 'Plan summary',
        aliases: ['description', 'details'],
      },
      {
        key: 'features',
        label: 'Features',
        required: false,
        description: 'Semicolon-separated feature list',
        aliases: ['features', 'benefits'],
      },
      {
        key: 'externalId',
        label: 'External Record ID',
        required: false,
        description: 'Stable source plan ID for reliable downstream references',
        aliases: ['externalid', 'legacyid', 'legacyplanid', 'sourceid'],
      },
      {
        key: 'status',
        label: 'Status',
        required: false,
        description: 'active or archived (defaults to active)',
        aliases: ['status'],
      },
      {
        key: 'createdAt',
        label: 'Created At (ISO)',
        required: false,
        description: 'Optional historical creation timestamp (ISO-8601)',
        aliases: ['createdat'],
      },
      {
        key: 'updatedAt',
        label: 'Updated At (ISO)',
        required: false,
        description: 'Optional historical update timestamp (ISO-8601)',
        aliases: ['updatedat'],
      },
    ],
    sampleRows: [
      [
        'Downtown Flagship',
        'Strength Quarterly',
        '3',
        '750.00',
        'AED',
        'Strength',
        'Full floor access',
        'Weights;Locker',
        '',
        'active',
        '',
        '',
      ],
    ],
  },
  {
    key: 'gym_memberships',
    endpointGroup: 'gym',
    title: 'Existing Customer Memberships',
    category: 'Gym Module',
    description:
      'Attach existing memberships to already-imported customers by external ID or phone/email, writing live-parity membership events and history.',
    requiredPermissions: ['gym:memberships:write'],
    requiresGymProduct: true,
    supportsDefaultBranch: true,
    supportsDefaultCountryCode: true,
    fields: [
      {
        key: 'branchName',
        label: 'Branch Name',
        required: false,
        description: 'Branch name or code (or select default branch)',
        aliases: ['branchname', 'branch', 'branchcode'],
      },
      {
        key: 'customerExternalId',
        label: 'Customer External ID',
        required: false,
        description:
          'Stable source customer ID (recommended when phones are shared)',
        aliases: ['customerexternalid', 'legacycustomerid'],
      },
      {
        key: 'customerPhone',
        label: 'Customer Phone',
        required: false,
        description:
          'Existing customer phone (supply external ID, phone, or email)',
        aliases: ['customerphone', 'phone', 'mobile', 'memberphone'],
      },
      {
        key: 'customerEmail',
        label: 'Customer Email',
        required: false,
        description: 'Existing customer email',
        aliases: ['customeremail', 'email', 'memberemail'],
      },
      {
        key: 'planExternalId',
        label: 'Plan External ID',
        required: false,
        description: 'Stable source plan ID (or supply Plan Name)',
        aliases: ['planexternalid', 'legacyplanid'],
      },
      {
        key: 'planName',
        label: 'Plan Name',
        required: false,
        description:
          'Exact active membership plan name (or supply Plan External ID)',
        aliases: ['planname', 'plan', 'membershipplan'],
      },
      {
        key: 'startDate',
        label: 'Start Date',
        required: false,
        description: 'Optional; never fabricated if omitted',
        aliases: ['startdate', 'fromdate', 'validfrom'],
      },
      {
        key: 'endDate',
        label: 'Expiry Date',
        required: true,
        description: 'Inclusive membership end date',
        aliases: ['enddate', 'expirydate', 'expirationdate', 'validuntil'],
      },
      {
        key: 'renewalCount',
        label: 'Renewal Count',
        required: false,
        description: 'Historical non-negative integer renewal count',
        aliases: ['renewalcount', 'renewals'],
      },
      {
        key: 'notes',
        label: 'Notes',
        required: false,
        description: 'Optional membership notes',
        aliases: ['notes', 'remarks'],
      },
      {
        key: 'externalId',
        label: 'Membership External ID',
        required: false,
        description: 'Stable source membership ID for idempotent retries',
        aliases: ['externalid', 'membershipexternalid', 'sourceid'],
      },
      {
        key: 'createdAt',
        label: 'Created At (ISO)',
        required: false,
        description: 'Optional historical creation timestamp (ISO-8601)',
        aliases: ['createdat'],
      },
      {
        key: 'updatedAt',
        label: 'Updated At (ISO)',
        required: false,
        description: 'Optional historical update timestamp (ISO-8601)',
        aliases: ['updatedat'],
      },
    ],
    sampleRows: [
      [
        'Downtown Flagship',
        '',
        '+971509876543',
        '',
        '',
        'Strength Quarterly',
        '2026-10-01',
        '2026-12-31',
        '0',
        'Existing active member',
        '',
        '',
        '',
      ],
    ],
  },
  {
    key: 'gym_customer_membership_register',
    endpointGroup: 'gym',
    title: 'Combined Customer & Membership Register',
    category: 'Gym Module',
    description:
      'Import customers and their active memberships together atomically — no customer is created if membership validation fails.',
    requiredPermissions: ['tenant:customers:write', 'gym:memberships:write'],
    requiresGymProduct: true,
    supportsDefaultBranch: true,
    supportsDefaultCountryCode: true,
    fields: [
      {
        key: 'branchName',
        label: 'Branch Name',
        required: false,
        description: 'Branch name or code (or select default branch)',
        aliases: ['branchname', 'branch', 'branchcode'],
      },
      {
        key: 'fullName',
        label: 'Full Name',
        required: true,
        description: 'Customer full name',
        aliases: ['fullname', 'name', 'customername', 'membername'],
      },
      {
        key: 'phone',
        label: 'Phone',
        required: true,
        description: 'Customer phone number',
        aliases: ['phone', 'mobile', 'phonenumber', 'contact'],
      },
      {
        key: 'email',
        label: 'Email',
        required: false,
        description: 'Customer email address',
        aliases: ['email', 'emailaddress'],
      },
      {
        key: 'dateJoined',
        label: 'Date Joined',
        required: false,
        description: 'Original join date',
        aliases: ['datejoined', 'joindate', 'joined'],
      },
      {
        key: 'planExternalId',
        label: 'Plan External ID',
        required: false,
        description: 'Stable source plan ID (or supply Plan Name)',
        aliases: ['planexternalid', 'legacyplanid'],
      },
      {
        key: 'planName',
        label: 'Plan Name',
        required: false,
        description: 'Active membership plan name',
        aliases: ['planname', 'plan', 'membershipplan'],
      },
      {
        key: 'startDate',
        label: 'Membership Start Date',
        required: false,
        description:
          'Optional; defaults to Date Joined if supplied, never fabricated',
        aliases: ['startdate', 'membershipstart', 'validfrom'],
      },
      {
        key: 'endDate',
        label: 'Membership Expiry Date',
        required: true,
        description: 'Inclusive membership expiry date',
        aliases: ['enddate', 'expirydate', 'expirationdate', 'validuntil'],
      },
      {
        key: 'memberCode',
        label: 'Member Code',
        required: false,
        description: 'Optional gym member ID / badge number',
        aliases: ['membercode', 'memberid', 'cardnumber'],
      },
      {
        key: 'emergencyContactName',
        label: 'Emergency Contact Name',
        required: false,
        description: 'Optional emergency contact person',
        aliases: ['emergencycontactname', 'emergencyname'],
      },
      {
        key: 'emergencyContactPhone',
        label: 'Emergency Contact Phone',
        required: false,
        description: 'Optional emergency contact phone',
        aliases: ['emergencycontactphone', 'emergencyphone'],
      },
      {
        key: 'notes',
        label: 'Customer Notes',
        required: false,
        description: 'General customer notes',
        aliases: ['notes', 'customernotes'],
      },
      {
        key: 'membershipNotes',
        label: 'Membership Notes',
        required: false,
        description: 'Membership-specific remarks',
        aliases: ['membershipnotes', 'remarks'],
      },
      {
        key: 'status',
        label: 'Customer Status',
        required: false,
        description: 'active or archived',
        aliases: ['status'],
      },
      {
        key: 'externalId',
        label: 'Customer External ID',
        required: false,
        description: 'Stable source customer ID',
        aliases: ['externalid', 'legacycustomerid', 'sourceid'],
      },
      {
        key: 'membershipExternalId',
        label: 'Membership External ID',
        required: false,
        description: 'Stable source membership ID',
        aliases: ['membershipexternalid'],
      },
      {
        key: 'photoCrop',
        label: 'Photo Crop JSON',
        required: false,
        description: 'Optional JSON crop box',
        aliases: ['photocrop'],
      },
      {
        key: 'legacyHasImage',
        label: 'Has Legacy Photo',
        required: false,
        description: 'true or false',
        aliases: ['legacyhasimage', 'hasimage'],
      },
      {
        key: 'createdAt',
        label: 'Created At (ISO)',
        required: false,
        description: 'Optional historical creation timestamp (ISO-8601)',
        aliases: ['createdat'],
      },
      {
        key: 'updatedAt',
        label: 'Updated At (ISO)',
        required: false,
        description: 'Optional historical update timestamp (ISO-8601)',
        aliases: ['updatedat'],
      },
      {
        key: 'archivedAt',
        label: 'Archived At (ISO)',
        required: false,
        description: 'Optional archival timestamp (ISO-8601)',
        aliases: ['archivedat', 'deletedat'],
      },
    ],
    sampleRows: [
      [
        'Downtown Flagship',
        'Sara Al Noor',
        '+971501112233',
        'sara@example.com',
        '2026-10-01',
        '',
        'Strength Quarterly',
        '2026-10-01',
        '2026-12-31',
        'MEM-1042',
        'Omar Al Noor',
        '+971501112234',
        '',
        'Imported register',
        'active',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
      ],
    ],
  },
  {
    key: 'historical_payments',
    endpointGroup: 'core',
    title: 'Historical Payment Records',
    category: 'Financial Records',
    description:
      'Import read-only historical receipts (including explicitly unresolved historical receipts) without creating operational payments or customer credit.',
    financialNotice:
      'Historical receipts are stored separately as read-only archive records. They never create operational payments, never inflate operational earned revenue, and never add customer credit.',
    requiredPermissions: ['tenant:payments:record'],
    supportsDefaultBranch: true,
    supportsDefaultCountryCode: true,
    fields: [
      {
        key: 'branchName',
        label: 'Branch Name',
        required: false,
        description: 'Branch name or code',
        aliases: ['branchname', 'branch', 'branchcode'],
      },
      {
        key: 'customerExternalId',
        label: 'Customer External ID',
        required: false,
        description: 'Stable source customer ID (required for shared phones)',
        aliases: ['customerexternalid', 'legacycustomerid'],
      },
      {
        key: 'customerPhone',
        label: 'Customer Phone',
        required: false,
        description:
          'Existing customer phone (supply external ID, phone, or email)',
        aliases: ['customerphone', 'phone', 'mobile'],
      },
      {
        key: 'customerEmail',
        label: 'Customer Email',
        required: false,
        description: 'Existing customer email',
        aliases: ['customeremail', 'email'],
      },
      {
        key: 'resolutionStatus',
        label: 'Resolution Status',
        required: false,
        description:
          'linked (default), unresolved_orphan_customer, or unresolved_quarantined_customer',
        aliases: ['resolutionstatus'],
      },
      {
        key: 'externalReference',
        label: 'Receipt / Transaction Reference',
        required: true,
        description: 'Unique external receipt ID from prior system',
        aliases: [
          'externalreference',
          'receiptid',
          'receiptnumber',
          'transactionid',
          'legacytransactionid',
          'reference',
        ],
      },
      {
        key: 'externalId',
        label: 'External Record ID',
        required: false,
        description: 'Stable source payment ID',
        aliases: ['externalid', 'legacypaymentid', 'sourceid'],
      },
      {
        key: 'amount',
        label: 'Amount',
        required: true,
        description: 'Receipt amount in major units',
        aliases: ['amount', 'total', 'receiptamount'],
      },
      {
        key: 'amountPaid',
        label: 'Amount Paid',
        required: false,
        description: 'Defaults to Amount if omitted',
        aliases: ['amountpaid', 'paidamount'],
      },
      {
        key: 'currency',
        label: 'Currency',
        required: false,
        description: 'Must match branch currency',
        aliases: ['currency'],
      },
      {
        key: 'method',
        label: 'Payment Method',
        required: true,
        description: 'cash, upi, card, bank_transfer, or other',
        aliases: ['method', 'paymentmethod', 'mode'],
      },
      {
        key: 'paidDate',
        label: 'Payment Date',
        required: true,
        description: 'Date payment was received',
        aliases: ['paiddate', 'paymentdate', 'date', 'paidon', 'effectivedate'],
      },
      {
        key: 'paidAt',
        label: 'Paid At (ISO)',
        required: false,
        description: 'Optional exact historical payment timestamp (ISO-8601)',
        aliases: ['paidat'],
      },
      {
        key: 'periodStart',
        label: 'Service Period Start',
        required: false,
        description: 'Optional coverage start date',
        aliases: ['periodstart', 'fromdate'],
      },
      {
        key: 'periodEnd',
        label: 'Service Period End',
        required: false,
        description: 'Optional coverage end date',
        aliases: ['periodend', 'todate'],
      },
      {
        key: 'planExternalId',
        label: 'Plan External ID',
        required: false,
        description: 'Optional source plan ID snapshot',
        aliases: ['planexternalid', 'legacyplanid'],
      },
      {
        key: 'planName',
        label: 'Plan / Item Label',
        required: false,
        description: 'Optional historical plan name snapshot',
        aliases: ['planname', 'plan', 'item'],
      },
      {
        key: 'durationMonths',
        label: 'Plan Duration (Months)',
        required: false,
        description: 'Optional historical plan duration snapshot',
        aliases: ['durationmonths', 'duration'],
      },
      {
        key: 'notes',
        label: 'Notes',
        required: false,
        description: 'Optional receipt notes',
        aliases: ['notes', 'remarks'],
      },
      {
        key: 'createdAt',
        label: 'Created At (ISO)',
        required: false,
        description: 'Optional historical creation timestamp (ISO-8601)',
        aliases: ['createdat'],
      },
    ],
    sampleRows: [
      [
        'Downtown Flagship',
        '',
        '+971509876543',
        '',
        'linked',
        'LEGACY-RCPT-2026-001',
        '',
        '750.00',
        '750.00',
        'AED',
        'card',
        '2026-10-01',
        '',
        '2026-10-01',
        '2026-12-31',
        '',
        'Strength Quarterly',
        '3',
        'Prior POS receipt',
        '',
      ],
    ],
  },
  {
    key: 'opening_balances',
    endpointGroup: 'core',
    title: 'Verified Opening Balances',
    category: 'Financial Records',
    description:
      'Post verified customer opening receivables or prepaid credits directly with balanced double-entry subledger entries.',
    financialNotice:
      'Opening balances never fabricate operational payments or sales invoices. Platform-authorized rows post balanced double-entry ledger records immediately (DR Receivable / CR Opening Equity, or DR Opening Equity / CR Customer Credit). Imported opening receivables can be settled via normal payments, and imported credits can be applied to future invoices.',
    requiredPermissions: [],
    supportsDefaultBranch: true,
    supportsDefaultCountryCode: true,
    fields: [
      {
        key: 'branchName',
        label: 'Branch Name',
        required: false,
        description: 'Branch name or code',
        aliases: ['branchname', 'branch', 'branchcode'],
      },
      {
        key: 'customerExternalId',
        label: 'Customer External ID',
        required: false,
        description:
          'Stable source customer ID (recommended when phones are shared)',
        aliases: ['customerexternalid', 'legacycustomerid'],
      },
      {
        key: 'customerPhone',
        label: 'Customer Phone',
        required: false,
        description:
          'Existing customer phone (supply external ID, phone, or email)',
        aliases: ['customerphone', 'phone', 'mobile'],
      },
      {
        key: 'customerEmail',
        label: 'Customer Email',
        required: false,
        description: 'Existing customer email',
        aliases: ['customeremail', 'email'],
      },
      {
        key: 'balanceType',
        label: 'Balance Type',
        required: true,
        description:
          'receivable (customer owes) or customer_credit (prepaid credit)',
        aliases: ['balancetype', 'type'],
      },
      {
        key: 'amount',
        label: 'Amount',
        required: true,
        description: 'Verified balance amount in major currency units',
        aliases: ['amount', 'balance', 'openingbalance'],
      },
      {
        key: 'currency',
        label: 'Currency',
        required: false,
        description: 'Must match branch currency',
        aliases: ['currency'],
      },
      {
        key: 'asOfDate',
        label: 'As-Of Date',
        required: true,
        description: 'Effective cutover date for the opening balance',
        aliases: ['asofdate', 'effectivedate', 'cutoverdate', 'date'],
      },
      {
        key: 'reference',
        label: 'Verification Reference',
        required: true,
        description: 'Unique audit reference / closing statement ID',
        aliases: ['reference', 'auditreference', 'ref', 'statementid'],
      },
      {
        key: 'notes',
        label: 'Notes',
        required: false,
        description: 'Optional verification notes',
        aliases: ['notes', 'remarks'],
      },
    ],
    sampleRows: [
      [
        'Downtown Flagship',
        '',
        '+971509876543',
        '',
        'receivable',
        '150.00',
        'AED',
        '2026-12-01',
        'OB-2026-CLOSE-001',
        'Verified unpaid balance from prior ledger',
      ],
    ],
  },
];

export function autoMapHeaders(
  headers: string[],
  fields: ImportFieldDefinition[],
  isSystemHeader: (header: string) => boolean
): Record<string, string> {
  const mapping: Record<string, string> = {};
  const usedTargets = new Set<string>();

  for (const header of headers) {
    if (isSystemHeader(header)) {
      continue;
    }
    const normalized = header
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    const matched = fields.find(
      (field) =>
        !usedTargets.has(field.key) &&
        (field.key.toLowerCase() === normalized ||
          field.aliases.includes(normalized))
    );
    if (matched) {
      mapping[header] = matched.key;
      usedTargets.add(matched.key);
    }
  }
  return mapping;
}

export function getImportTypeLabel(key: string): string {
  return TENANT_IMPORT_DEFINITIONS.find((def) => def.key === key)?.title ?? key;
}
