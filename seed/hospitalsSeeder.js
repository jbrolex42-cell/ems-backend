require('dotenv').config();

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Hospital = require('../models/Hospital');

const DATA_FILE = path.join(
  __dirname,
  '../data/kenya-hospital-candidates.json'
);

function mapLevel(value) {
  const match = String(value || '').match(/LEVEL\s*([2-6])/i);

  if (!match) return undefined;

  return `level_${match[1]}`;
}

function mapOwnership(value) {
  const ownership = String(value || '').toUpperCase();

  if (/FAITH|MISSION|CHURCH|FBO/.test(ownership)) {
    return 'faith_based';
  }

  if (/NGO/.test(ownership)) {
    return 'NGO';
  }

  if (/PRIVATE|COMPANY|LIMITED|PROPRIET/.test(ownership)) {
    return 'private';
  }

  if (/PUBLIC|GOVERNMENT|GOK/.test(ownership)) {
    return 'public';
  }

  return 'public';
}

function getRecords(parsed) {
  if (Array.isArray(parsed)) return parsed;

  if (Array.isArray(parsed?.data?.searchFacilities?.data)) {
    return parsed.data.searchFacilities.data;
  }

  if (Array.isArray(parsed?.searchFacilities?.data)) {
    return parsed.searchFacilities.data;
  }

  if (Array.isArray(parsed?.candidates)) {
    return parsed.candidates;
  }

  throw new Error('Could not find the hospital candidate array in the JSON file.');
}

async function main() {
  if (!fs.existsSync(DATA_FILE)) {
    throw new Error(`Candidate file not found: ${DATA_FILE}`);
  }

  const mongoUri =
    process.env.MONGO_URI ||
    process.env.MONGODB_URI;

  if (!mongoUri) {
    throw new Error(
      'MongoDB connection string not found. Expected MONGO_URI or MONGODB_URI in backend .env'
    );
  }

  const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const records = getRecords(parsed);

  console.log(`Loaded ${records.length} registry candidates.`);

  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB.');

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < records.length; i++) {
    const record = records[i];

    try {
      const registrationNumber = String(
        record.registrationNumber || ''
      ).trim();

      const name = String(record.officialName || '').trim();

      if (!registrationNumber || !name) {
        skipped++;
        continue;
      }

      const address = record.address || {};
      const county = String(address.county || '').trim() || 'Unknown';
      const subCounty = String(address.subCounty || '').trim();
      const town = String(address.town || '').trim();

      const status = String(
        record.regulatoryOperationalStatus?.operationalStatus || 'UNKNOWN'
      ).toUpperCase();

      const level = mapLevel(record.kephLevel);
      const ownership = String(record.facilityOwnership || '').trim();

      const values = {
        name,
        county,
        type: mapOwnership(ownership),

        registryRegistrationNumber: registrationNumber,
        registryFidCode: record.fidCode || undefined,
        registryFrCode: record.frCode || undefined,
        registryFacilityType: record.facilityType || undefined,
        registryKephLevel: record.kephLevel || undefined,
        registryOwnership: ownership || undefined,
        registryOperationalStatus: status,
        isActive: status === 'ACTIVE'
      };

      if (subCounty) values.subCounty = subCounty;
      if (town) values.address = town;
      if (level) values.level = level;

      const licenseEndDate = record.facilityLicenseEndDate;
      if (licenseEndDate) {
        const parsedDate = new Date(licenseEndDate);

        if (!Number.isNaN(parsedDate.getTime())) {
          values.registryLicenseEndDate = parsedDate;
        }
      }

      if (record.facilityLicenseStatus) {
        values.registryLicenseStatus = record.facilityLicenseStatus;
      }

      // First match by registry registration number.
      let hospital = await Hospital.findOne({
        registryRegistrationNumber: registrationNumber
      });

      // Otherwise reuse an existing manually entered hospital
      // with the same name and county.
      if (!hospital) {
        hospital = await Hospital.findOne({
          name,
          county
        });
      }

      const isNew = !hospital;

      if (!hospital) {
        hospital = new Hospital();
      }

      // Update registry-supplied fields without clearing existing
      // phone, email, GPS, SHA, capabilities or bed information.
      Object.assign(hospital, values);

      await hospital.save();

      if (isNew) inserted++;
      else updated++;

    } catch (error) {
      failed++;
      console.error(
        `Failed record ${i + 1} (${record.registrationNumber || 'unknown'}): ${error.message}`
      );
    }

    if ((i + 1) % 50 === 0 || i + 1 === records.length) {
      console.log(
        `Processed ${i + 1}/${records.length} | New: ${inserted} | Updated: ${updated} | Skipped: ${skipped} | Failed: ${failed}`
      );
    }
  }

  console.log('\nHospital import finished.');
  console.log({
    total: records.length,
    inserted,
    updated,
    skipped,
    failed
  });

  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error('Hospital import failed:', error.message);

  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }

  process.exitCode = 1;
});

if (town && (!hospital || !hospital.address)) {
  values.address = town;
}