import 'dotenv/config';
import { prisma, checkPrismaConnection } from '../server/prismaService.ts';
import { assertIsolatedTestDatabase } from './lib/test-env-guard.ts';

const DB_URL = assertIsolatedTestDatabase(
  process.env.TEST_DATABASE_URL || 'postgresql://highflyer@localhost:5432/sahachara_ops_test_db'
);
process.env.DATABASE_URL = DB_URL;

async function main() {
  const mode = process.argv[2] || 'seed';
  await checkPrismaConnection();

  if (mode === 'cleanup') {
    console.log('[LargeDataset] Cleaning up LQ-* synthetic qualification records...');
    await prisma.invoice.deleteMany({ where: { id: { startsWith: 'lq-inv-' } } });
    await prisma.appointment.deleteMany({ where: { id: { startsWith: 'lq-apt-' } } });
    await prisma.patient.deleteMany({ where: { id: { startsWith: 'lq-pat-' } } });
    await prisma.auditLog.deleteMany({ where: { id: { startsWith: 'lq-aud-' } } });
    console.log('[LargeDataset] Cleanup complete.');
    await prisma.$disconnect();
    return;
  }

  console.log('[LargeDataset] Seeding 1,000 patients, 1,000 appointments, 1,000 invoices, 10,000 audit logs...');
  const t0 = Date.now();

  const patients = Array.from({ length: 1000 }, (_, i) => ({
    id: `lq-pat-${i}`,
    mrn: `SAH-LQ-${String(i + 1).padStart(5, '0')}`,
    firstName: 'LoadQual',
    lastName: `Patient${String(i + 1).padStart(4, '0')}`,
    age: 20 + (i % 60),
    gender: i % 2 === 0 ? 'Female' : 'Male',
    phone: `91000${String(i).padStart(5, '0')}`,
    address: 'Munnar Hills, Kerala',
    emergencyContact: { name: 'Emergency Kin', phone: '9100099999', relation: 'Spouse' },
    isRegistered: true
  }));
  await prisma.patient.createMany({ data: patients, skipDuplicates: true });

  const today = new Date();
  const appointments = Array.from({ length: 1000 }, (_, i) => ({
    id: `lq-apt-${i}`,
    patientId: `lq-pat-${i}`,
    patientName: `LoadQual Patient${String(i + 1).padStart(4, '0')}`,
    patientMrn: `SAH-LQ-${String(i + 1).padStart(5, '0')}`,
    doctorName: 'Dr. Vikram Seth',
    department: 'Kayachikitsa',
    dateTime: new Date(today.getTime() + (i % 30) * 86400000),
    timeSlot: `${String(9 + (i % 8)).padStart(2, '0')}:00 AM`,
    status: i % 3 === 0 ? 'completed' : 'scheduled',
    type: 'consultation'
  }));
  await prisma.appointment.createMany({ data: appointments, skipDuplicates: true });

  const invoices = Array.from({ length: 1000 }, (_, i) => ({
    id: `lq-inv-${i}`,
    invoiceNumber: `INV-LQ-${String(i + 1).padStart(5, '0')}`,
    patientId: `lq-pat-${i}`,
    patientName: `LoadQual Patient${String(i + 1).padStart(4, '0')}`,
    mrn: `SAH-LQ-${String(i + 1).padStart(5, '0')}`,
    subtotal: 500,
    totalAmount: 500,
    paidAmount: i % 2 === 0 ? 500 : 0,
    balance: i % 2 === 0 ? 0 : 500,
    status: 'issued',
    paymentStatus: i % 2 === 0 ? 'paid' : 'unpaid',
    items: [{ description: 'Qualification Consultation', quantity: 1, unitPrice: 500, total: 500 }]
  }));
  await prisma.invoice.createMany({ data: invoices, skipDuplicates: true });

  // Insert 10,000 audit logs in two 5,000-row batches
  for (let batch = 0; batch < 2; batch++) {
    const logs = Array.from({ length: 5000 }, (_, j) => {
      const idx = batch * 5000 + j;
      return {
        id: `lq-aud-${idx}`,
        actor: 'Qualification Seeder',
        role: 'SUPER_ADMIN',
        category: idx % 2 === 0 ? 'clinical' : 'billing',
        action: 'LARGE_DATASET_QUAL_EVENT',
        details: `Synthetic qualification audit entry #${idx + 1}`
      };
    });
    await prisma.auditLog.createMany({ data: logs, skipDuplicates: true });
  }

  console.log(`[LargeDataset] Seeded in ${Date.now() - t0} ms.`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
