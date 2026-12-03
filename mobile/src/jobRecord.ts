import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'fieldcapture.currentJob.v1';

export type FieldValue = {
  value: string | null;
  confidence: number;
};

export type QualitySnapshot = {
  brightness: number;
  blur: number;
  centerDetail: number;
};

export type CaptureSource = 'mock_phone_camera' | 'imported_test_image';

export type NameplateFields = {
  make: FieldValue;
  model: FieldValue;
  serialNumber: FieldValue;
  manufactureDate: FieldValue;
};

export type Evidence = {
  id: string;
  kind: 'nameplate' | 'damage';
  capturedAt: string;
  imageUri: string;
  source?: CaptureSource;
  uploadStatus: 'pending' | 'uploaded';
  uploadedAt?: string;
  quality: QualitySnapshot;
  fields: Record<string, FieldValue>;
};

export type FieldNote = {
  id: string;
  createdAt: string;
  text: string;
  confidence: number;
  fields: Record<string, FieldValue>;
};

export type DraftLineItem = {
  code: string;
  description: string;
  unit: string;
  reason: string;
  confidence: number;
};

export type JobRecord = {
  schemaVersion: '1.0';
  jobId: string;
  status: 'draft';
  startedAt: string;
  updatedAt: string;
  uploadConnection: 'online' | 'offline';
  lastUploadAt?: string;
  evidence: Evidence[];
  notes: FieldNote[];
  draftLineItems: DraftLineItem[];
};

export const LINE_ITEM_CATALOG = [
  {code: 'INS-MOISTURE', description: 'Inspect and document moisture', unit: 'each'},
  {code: 'DRY-EXTRACT', description: 'Extract standing water', unit: 'sq ft'},
  {code: 'DRY-AIRMOVER', description: 'Air mover', unit: 'day'},
  {code: 'DRY-DEHUM', description: 'Dehumidifier', unit: 'day'},
  {code: 'DEM-DRYWALL', description: 'Remove damaged drywall', unit: 'sq ft'},
  {code: 'RPL-DRYWALL', description: 'Replace drywall', unit: 'sq ft'},
  {code: 'FIN-PAINT', description: 'Prime and paint surface', unit: 'sq ft'},
  {code: 'DEM-INSULATION', description: 'Remove wet insulation', unit: 'sq ft'},
  {code: 'RPL-INSULATION', description: 'Replace insulation', unit: 'sq ft'},
  {code: 'DEM-FLOOR', description: 'Remove damaged flooring', unit: 'sq ft'},
  {code: 'RPL-SUBFLOOR', description: 'Replace damaged subfloor', unit: 'sq ft'},
  {code: 'CLN-ANTIMIC', description: 'Apply antimicrobial treatment', unit: 'sq ft'},
] as const;

export function createJobRecord(): JobRecord {
  const now = new Date().toISOString();
  return {
    schemaVersion: '1.0',
    jobId: `job-${Date.now()}`,
    status: 'draft',
    startedAt: now,
    updatedAt: now,
    uploadConnection: 'online',
    evidence: [],
    notes: [],
    draftLineItems: [],
  };
}

export async function loadJobRecord(): Promise<JobRecord> {
  const stored = await AsyncStorage.getItem(STORAGE_KEY);
  if (!stored) {
    return createJobRecord();
  }
  const parsed = JSON.parse(stored) as JobRecord;
  if (parsed.schemaVersion !== '1.0') {
    return createJobRecord();
  }
  const hasPendingEvidence = parsed.evidence.some(
    item => item.uploadStatus === 'pending',
  );
  return {
    ...parsed,
    uploadConnection:
      parsed.uploadConnection ?? (hasPendingEvidence ? 'offline' : 'online'),
  };
}

export async function saveJobRecord(job: JobRecord): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(job));
}

export function recordNameplate(
  job: JobRecord,
  fields: NameplateFields,
  imageUri: string,
  source: CaptureSource,
  quality: QualitySnapshot,
): JobRecord {
  const now = new Date().toISOString();
  const evidence: Evidence = {
    id: 'nameplate-primary',
    kind: 'nameplate',
    capturedAt: now,
    imageUri,
    source,
    uploadStatus: job.uploadConnection === 'online' ? 'uploaded' : 'pending',
    uploadedAt: job.uploadConnection === 'online' ? now : undefined,
    quality,
    fields,
  };
  return {
    ...job,
    updatedAt: now,
    evidence: [...job.evidence.filter(item => item.id !== evidence.id), evidence],
  };
}

export function recordNote(job: JobRecord, text: string, confidence: number): JobRecord {
  const now = new Date().toISOString();
  return {
    ...job,
    updatedAt: now,
    notes: [
      ...job.notes,
      {
        id: `note-${Date.now()}`,
        createdAt: now,
        text,
        confidence,
        fields: extractNoteFields(text, confidence),
      },
    ],
  };
}

export function recordDamage(
  job: JobRecord,
  room: string,
  surface: string,
  speechConfidence: number,
  damageType: FieldValue,
  roughSize: FieldValue,
  source: CaptureSource,
  imageUri: string,
  quality: QualitySnapshot,
): JobRecord {
  const now = new Date().toISOString();
  const evidence: Evidence = {
    id: `damage-${Date.now()}`,
    kind: 'damage',
    capturedAt: now,
    imageUri,
    source,
    uploadStatus: job.uploadConnection === 'online' ? 'uploaded' : 'pending',
    uploadedAt: job.uploadConnection === 'online' ? now : undefined,
    quality,
    fields: {
      room: {value: room, confidence: speechConfidence},
      surface: {value: surface, confidence: speechConfidence},
      damageType,
      roughSize,
    },
  };
  const evidenceList = [...job.evidence, evidence];
  return {
    ...job,
    updatedAt: now,
    evidence: evidenceList,
    draftLineItems: mapLineItems(evidenceList),
  };
}

export function changeUploadConnection(
  job: JobRecord,
  connection: 'online' | 'offline',
): JobRecord {
  const now = new Date().toISOString();
  if (connection === 'offline') {
    return {...job, uploadConnection: connection, updatedAt: now};
  }

  const hadPendingEvidence = job.evidence.some(item => item.uploadStatus === 'pending');
  return {
    ...job,
    uploadConnection: connection,
    updatedAt: now,
    lastUploadAt: hadPendingEvidence ? now : job.lastUploadAt,
    evidence: job.evidence.map(item =>
      item.uploadStatus === 'pending'
        ? {...item, uploadStatus: 'uploaded' as const, uploadedAt: now}
        : item,
    ),
  };
}

function mapLineItems(evidence: Evidence[]): DraftLineItem[] {
  const damage = evidence.filter(item => item.kind === 'damage');
  const codes = new Set<string>();
  for (const item of damage) {
    codes.add('INS-MOISTURE');
    const surface = item.fields.surface?.value?.toLowerCase() ?? '';
    const damageType = item.fields.damageType?.value?.toLowerCase() ?? '';
    if (damageType.includes('water') || damageType.includes('stain')) {
      codes.add('DRY-AIRMOVER');
      codes.add('DRY-DEHUM');
    }
    if (damageType.includes('mold')) {
      codes.add('CLN-ANTIMIC');
    }
    if (surface.includes('wall') || surface.includes('ceiling')) {
      codes.add('DEM-DRYWALL');
      codes.add('RPL-DRYWALL');
      codes.add('FIN-PAINT');
    }
    if (surface.includes('floor') || surface.includes('subfloor')) {
      codes.add('DEM-FLOOR');
      codes.add('RPL-SUBFLOOR');
    }
  }

  return LINE_ITEM_CATALOG.filter(item => codes.has(item.code)).map(item => ({
    ...item,
    reason: 'Drafted from captured damage evidence; quantity requires review.',
    confidence: 0.55,
  }));
}

function extractNoteFields(
  text: string,
  speechConfidence: number,
): Record<string, FieldValue> {
  const normalized = text.toLowerCase();
  const findKeyword = (words: string[]) =>
    words.find(word => normalized.includes(word)) ?? null;
  const subject = findKeyword([
    'subfloor',
    'drywall',
    'ceiling',
    'floor',
    'wall',
    'cabinet',
    'pipe',
  ]);
  const condition = findKeyword([
    'soft',
    'wet',
    'damp',
    'stained',
    'cracked',
    'sagging',
    'warped',
    'leaking',
  ]);
  const locationMatch = normalized.match(
    /\b(?:by|near|under|above|behind|inside)\s+(.+)$/,
  );
  const category = /wet|damp|water|stain|leak|moisture/.test(normalized)
    ? 'moisture observation'
    : /soft|crack|sag|warp/.test(normalized)
      ? 'material condition'
      : 'general observation';

  return {
    category: {value: category, confidence: condition ? 0.75 : 0.55},
    subject: {value: subject, confidence: subject ? 0.8 : 0},
    condition: {value: condition, confidence: condition ? 0.8 : 0},
    location: {
      value: locationMatch?.[1] ?? null,
      confidence: locationMatch ? speechConfidence : 0,
    },
  };
}
