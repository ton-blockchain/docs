// @ts-check

import path from 'node:path';

export const openapiInputs = {
  v2: path.resolve('content/api/v2.json'),
  v3: path.resolve('content/api/v3.yaml'),
  emulate: path.resolve('content/api/emulate.json'),
  webhooks: path.resolve('content/api/webhooks.yaml'),
};

/**
 * @param id {keyof typeof openapiInputs}
 * @returns {import('fumadocs-openapi').SchemaToPagesOptions & { per: 'operation' }}
 */
export const pageOptions = (id) => ({
  per: 'operation',
  // Tag grouping drops the untagged inbound webhook.
  groupBy: id === 'webhooks' ? 'none' : 'tag',
  name: (entry) => {
    if (entry.type === 'webhook' && entry.item.name === 'subscriptionDelivery') {
      return 'subscription';
    }
    const slug = entry.info.title
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
    return id === 'webhooks' && entry.type === 'operation' ? `subscriptions/${slug}` : slug;
  },
});
