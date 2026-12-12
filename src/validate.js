'use strict';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Validate and normalise `input` against `spec`.
 * spec: { field: { type: 'string'|'text'|'number'|'int'|'date'|'enum'|'email', required?, values?, min? } }
 * Returns { value, errors }. Empty strings become null. Unknown fields are dropped.
 */
function validate(spec, input) {
  const value = {};
  const errors = {};
  for (const [field, rule] of Object.entries(spec)) {
    let v = input[field];
    if (typeof v === 'string') v = v.trim();
    if (v === '' || v === undefined) v = null;

    if (v === null) {
      if (rule.required) errors[field] = 'is required';
      else value[field] = rule.default !== undefined ? rule.default : null;
      continue;
    }

    switch (rule.type) {
      case 'string':
      case 'text':
        if (typeof v !== 'string') { errors[field] = 'must be text'; break; }
        if (v.length > (rule.type === 'string' ? 200 : 5000)) { errors[field] = 'is too long'; break; }
        value[field] = v;
        break;
      case 'email':
        if (typeof v !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { errors[field] = 'must be a valid email'; break; }
        value[field] = v.toLowerCase();
        break;
      case 'number':
      case 'int': {
        const n = typeof v === 'number' ? v : Number(v);
        if (!Number.isFinite(n)) { errors[field] = 'must be a number'; break; }
        if (rule.type === 'int' && !Number.isInteger(n)) { errors[field] = 'must be a whole number'; break; }
        if (rule.min !== undefined && n < rule.min) { errors[field] = `must be at least ${rule.min}`; break; }
        value[field] = rule.type === 'number' ? Math.round(n * 100) / 100 : n;
        break;
      }
      case 'date':
        if (!isValidDate(v)) { errors[field] = 'must be a date (YYYY-MM-DD)'; break; }
        value[field] = v;
        break;
      case 'enum':
        if (!rule.values.includes(v)) { errors[field] = `must be one of: ${rule.values.join(', ')}`; break; }
        value[field] = v;
        break;
      default:
        throw new Error(`Unknown rule type ${rule.type}`);
    }
  }
  return { value, errors };
}

module.exports = { validate, isValidDate };
