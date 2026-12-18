const { randomBytes } = require('node:crypto');
const { verifyAdmin } = require('./reference-admin.cjs');

const secret = () => process.env.STORE_REFERENCE_ADMIN_SECRET;
const verify = (req, purpose) => verifyAdmin(req, secret(), Date.now() / 1000, ['admin', 'member'], purpose);
const verifyEditor = req => verify(req, 'store-builder');
const verifyService = req => verify(req, 'store-builder-service');

async function storeForCapture(db, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) ||
      !verify({ headers: { authorization: 'Bearer ' + token } }, 'store-builder-capture')) return null;
  const ticket = JSON.parse(Buffer.from(token.split('.')[0], 'base64url'));
  const result = await db.execute({sql: 'SELECT * FROM stores WHERE id = ?', args: [ticket.sub]});
  return result.rows[0] || null;
}
const isDesignerToken = token => typeof token === 'string' && /^d_[A-Za-z0-9_-]{43}$/.test(token);
const isCustomerToken = token => typeof token === 'string' && /^c_[A-Za-z0-9_-]{43}$/.test(token);
const newToken = prefix => prefix + randomBytes(32).toString('base64url');

async function storeForToken(db, token, role) {
  const customer = role === 'customer';
  if (customer ? !isCustomerToken(token) : !isDesignerToken(token)) return null;
  const result = await db.execute({
    sql: customer ? 'SELECT * FROM stores WHERE customer_token = ?' : 'SELECT * FROM stores WHERE share_token = ?',
    args: [token],
  });
  return result.rows[0] || null;
}

async function storeForCustomerSlug(db, slug) {
  if (typeof slug !== 'string' || slug.length > 160 || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) return null;
  const result = await db.execute({
    sql: 'SELECT * FROM stores WHERE id = ? AND customer_token IS NOT NULL',
    args: [slug],
  });
  const row = result.rows[0];
  return isCustomerToken(row?.customer_token) ? row : null;
}

const select = (obj, keys) => Object.fromEntries(keys.filter(key => obj?.[key] != null).map(key => [key, obj[key]]));
const array = list => Array.isArray(list) ? list : [];
const banner = ['headerBanner', 'headerBannerMobile', 'heroBannerDimensions', 'heroBannerMobileDimensions'];
function customerData(data) {
  const mobile = data.customerPreviewMobile !== false;
  const publicBanner = mobile ? banner : ['headerBanner', 'heroBannerDimensions'];
  return {
    ...select(data, ['brandName', 'marketplace', 'heroMessage', ...publicBanner]),
    customerPreviewMobile: mobile,
    products: array(data.products).map(product => select(product, ['asin','name','price','currency','image','rating','reviews'])),
    pages: array(data.pages).filter(Boolean).map(page => ({
      ...select(page, ['id','name','parentId', ...publicBanner]),
      sections: array(page.sections).filter(Boolean).map(section => ({
        ...select(section, ['id','layoutId']),
        tiles: array(section.tiles).filter(Boolean).map(tile => select(tile, [
          'id','type','imageCategory','uploadedImage','videoThumbnail','bgColor','asins','collectionTitle',
          'dimensions','syncDimensions','linkAsin','linkUrl','textAlign','textOverlay','productSelector','hotspots','shoppableHotspots',
          ...(mobile ? ['uploadedImageMobile','mobileDimensions'] : []),
        ])),
      })),
    })),
  };
}

module.exports = { verifyEditor, verifyService, isDesignerToken, isCustomerToken, newToken, storeForToken, storeForCapture, storeForCustomerSlug, customerData };
