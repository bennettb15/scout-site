import { FOLLOW_UP_RENDER_VERSION } from '../api-lib/tenantComparison.js';
import { createTenantComparisonHandler } from './tenant-comparison.js';

export default createTenantComparisonHandler({
  kind: 'follow_up_property',
  renderVersion: FOLLOW_UP_RENDER_VERSION,
  reportName: 'Follow Up Property Report',
});
