require('dotenv').config();

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Hospital = require('../models/Hospital');

const DATA_FILE = path.join(
  __dirname,
  '../data/kenya-healthcare-facilities.json'
);

const APPLY_CHANGES = process.argv.includes('--apply');

const VALID_CATEGORIES = [
  'hospital',
  'clinic',
  'dispensary',
  'health_centre',
  'medical_centre',
  'nursing_home',
  'maternity'
];

const VALID_STATUSES = [
  'ACTIVE',
  'INACTIVE',
  'CLOSED',
  'UNKNOWN',
  'DEC_CASE',
  'DEREGISTERED',
  'SUSPENDED'
];

function clean(value) {
  if (value === null || value === undefined) return '';

  const result = String(value).trim();

  if (
    !result ||
    result.toUpperCase() === 'NULL' ||
    result === '-'
  ) {
    return '';
  }

  return result;
}

function mapLevel(value) {
  const normalized = clean(value).toUpperCase();

  const match = normalized.match(/^LEVEL\s*([2-6])(?:[A-Z])?$/);

  if (!match) return undefined;

  return `level_${match[1]}`;
}

function mapOwnership(value) {
  const ownership = clean(value).toUpperCase();

  if (!ownership) return 'unknown';

  if (/FAITH|MISSION|CHURCH|FBO/.test(ownership)) {
    return 'faith_based';
  }

  if (/NGO/.test(ownership)) return 'NGO';

  if (/PRIVATE|COMPANY|LIMITED|PROPRIET/.test(ownership)) {
    return 'private';
  }

  if (/PUBLIC|GOVERNMENT|GOK/.test(ownership)) {
    return 'public';
  }

  return 'unknown';
}

function mapCategory(value) {
  const category = clean(value).toLowerCase();

  return VALID_CATEGORIES.includes(category)
    ? category
    : null;
}

function mapStatus(value) {
  const status = clean(value).toUpperCase();

  return VALID_STATUSES.includes(status)
    ? status
    : 'UNKNOWN';
}

function getRecords(parsed) {
  if (Array.isArray(parsed)) return parsed;

  if (Array.isArray(parsed?.data?.searchFacilities?.data)) {
    return parsed.data.searchFacilities.data;
  }

  if (Array.isArray(parsed?.searchFacilities?.data)) {
    return parsed.searchFacilities.data;
  }

  if (Array.isArray(parsed?.facilities)) {
    return parsed.facilities;
  }

  throw new Error(
    'Could not find a valid facility array in the JSON file.'
  );
}

function buildRegistryValues(record) {
  const registrationNumber = clean(record.registrationNumber);
  const name = clean(record.officialName);
  const category = mapCategory(record.facilityCategory);

  if (!registrationNumber || !name || !category) {
    return null;
  }

  const address = record.address || {};

  const county = clean(address.county) || 'Unknown';
  const subCounty = clean(address.subCounty);
  const town = clean(address.town);

  const status = mapStatus(
    record.regulatoryOperationalStatus?.operationalStatus
  );

  const level = mapLevel(record.kephLevel);

  const values = {
    registryRegistrationNumber: registrationNumber,
    registryOperationalStatus: status,
    registryOwnership: clean(record.facilityOwnership) || undefined
  };

  const fidCode = clean(record.fidCode);
  const frCode = clean(record.frCode);
  const facilityType = clean(record.facilityType);
  const kephLevel = clean(record.kephLevel);
  const ownership = clean(record.facilityOwnership);
  const licenseStatus = clean(record.facilityLicenseStatus);

  if (fidCode) values.registryFidCode = fidCode;
  if (frCode) values.registryFrCode = frCode;
  if (facilityType) values.registryFacilityType = facilityType;
  if (kephLevel) values.registryKephLevel = kephLevel;
  if (licenseStatus) values.registryLicenseStatus = licenseStatus;

  return {
    registrationNumber,
    name,
    category,
    county,
    subCounty,
    town,
    ownershipType: mapOwnership(ownership),
    level,
    status,
    values
  };
}

async function main() {
  console.log('\n========================================');
  console.log(' KENYA HEALTH FACILITY REGISTRY IMPORT');
  console.log('========================================');

  console.log(
    APPLY_CHANGES
      ? '\nMODE: APPLY CHANGES'
      : '\nMODE: DRY RUN — NO DATABASE CHANGES'
  );

  if (!fs.existsSync(DATA_FILE)) {
    throw new Error(`Registry data file not found: ${DATA_FILE}`);
  }

  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;

  if (!mongoUri) {
    throw new Error(
      'MONGO_URI or MONGODB_URI is missing from backend .env'
    );
  }

  console.log('\nReading registry JSON...');

  const rawJson = fs.readFileSync(DATA_FILE, 'utf8')
    .replace(/^\uFEFF/, '');

  const records = getRecords(JSON.parse(rawJson));

  console.log(`Registry records found: ${records.length}`);

  const seenRegistrationNumbers = new Set();

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;
  let duplicates = 0;

  const failures = [];

  await mongoose.connect(mongoUri);

  console.log('Connected to MongoDB.');

  try {
    for (let i = 0; i < records.length; i++) {
      const record = records[i];

      try {
        const mapped = buildRegistryValues(record);

        if (!mapped) {
          skipped++;
          continue;
        }

        const {
          registrationNumber,
          name,
          category,
          county,
          subCounty,
          town,
          ownershipType,
          level,
          status,
          values
        } = mapped;

        if (seenRegistrationNumbers.has(registrationNumber)) {
          duplicates++;
          skipped++;
          continue;
        }

        seenRegistrationNumbers.add(registrationNumber);

        // Registration number is the ONLY matching key.
        const existing = await Hospital.findOne({
          registryRegistrationNumber: registrationNumber
        });

        if (existing) {
          updated++;

          if (APPLY_CHANGES) {
            // Only registry metadata is updated.
            // Manually managed fields are deliberately untouched.
            Object.assign(existing, values);
            await existing.save();
          }
        } else {
          inserted++;

          if (APPLY_CHANGES) {
            // New facilities receive registry-derived information.
            const newHospital = new Hospital({
              name,
              facilityCategory: category,
              type: ownershipType,
              county,
              registryRegistrationNumber: registrationNumber,
              registryFidCode: values.registryFidCode,
              registryFrCode: values.registryFrCode,
              registryFacilityType: values.registryFacilityType,
              registryKephLevel: values.registryKephLevel,
              registryOwnership: values.registryOwnership,
              registryOperationalStatus: status,
              isActive: status === 'ACTIVE',

              ...(subCounty ? { subCounty } : {}),
              ...(town ? { address: town } : {}),
              ...(level ? { level } : {}),
              ...(values.registryLicenseStatus
                ? { registryLicenseStatus: values.registryLicenseStatus }
                : {})
            });

            await newHospital.save();
          }
        }
      } catch (error) {
        failed++;

        failures.push({
          record: i + 1,
          registrationNumber: clean(record.registrationNumber),
          error: error.message
        });

        if (failures.length <= 10) {
          console.error(
            `Failed record ${i + 1}: ${error.message}`
          );
        }
      }

      if ((i + 1) % 500 === 0 || i + 1 === records.length) {
        console.log(
          `Processed ${i + 1}/${records.length} | ` +
          `New: ${inserted} | Existing: ${updated} | ` +
          `Skipped: ${skipped} | Failed: ${failed}`
        );
      }
    }
  } finally {
    await mongoose.disconnect();
  }

  console.log('\n========================================');
  console.log(' IMPORT REPORT');
  console.log('========================================');

  console.log(`Total registry records: ${records.length}`);
  console.log(`New facilities:         ${inserted}`);
  console.log(`Existing facilities:    ${updated}`);
  console.log(`Skipped:                ${skipped}`);
  console.log(`Duplicate registrations: ${duplicates}`);
  console.log(`Failed:                 ${failed}`);

  if (!APPLY_CHANGES) {
    console.log('\nDRY RUN COMPLETE.');
    console.log('No hospital records were created or updated.');
  } else {
    console.log('\nIMPORT COMPLETE.');
    console.log('Registry import changes were saved.');
  }

  if (failures.length > 0) {
    console.log('\nFirst failed records:');
    console.log(JSON.stringify(failures.slice(0, 10), null, 2));
  }
}

main().catch(async (error) => {
  console.error('\nIMPORT STOPPED:', error.message);

  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }

  process.exitCode = 1;
});