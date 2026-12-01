/**
 * 腾讯云 CloudBase 云函数示例：storeAdminApi/index.js
 * 用途：当需要更严格的服务端鉴权（例如企业微信免登校验、大批量原子导入、服务端数据清洗）时启用。
 * 依赖：@cloudbase/node-sdk
 */
const cloudbase = require('@cloudbase/node-sdk');

const app = cloudbase.init({
  env: cloudbase.SYMBOL_CURRENT_ENV,
});
const db = app.database();

exports.main = async (event, context) => {
  const { action, storeId, payload } = event || {};
  const authInfo = app.auth().getUserInfo();
  const uid = authInfo?.uid;

  if (!uid) {
    return { ok: false, error: 'UNAUTHORIZED: 请先登录管理员账号' };
  }

  // 校验管理员白名单或门店所有者
  const adminRes = await db.collection('admins').doc(uid).get();
  const isAdmin = Array.isArray(adminRes.data) ? adminRes.data.length > 0 : Boolean(adminRes.data);

  if (action === 'checkRole') {
    return { ok: true, uid, isAdmin };
  }

  if (!storeId || !/^[a-zA-Z0-9_-]{1,64}$/.test(storeId)) {
    return { ok: false, error: 'INVALID_STORE_ID' };
  }

  const storeRes = await db.collection('stores').doc(storeId).get();
  const storeDoc = Array.isArray(storeRes.data) ? storeRes.data[0] : storeRes.data;

  if (storeDoc && !isAdmin && storeDoc.ownerId !== uid) {
    return { ok: false, error: 'FORBIDDEN: 仅管理员或门店所有者可修改数据' };
  }

  if (action === 'syncPublicShare') {
    const isPublicShare = Boolean(payload?.isPublicShare);
    const now = db.serverDate();
    await db.collection('stores').doc(storeId).update({ isPublicShare, updatedAt: now });
    await db.collection('store_layouts').doc(`${storeId}__current`).update({ isPublicShare, updatedAt: now });
    await db.collection('store_sale_months').where({ storeId }).update({ isPublicShare, updatedAt: now });
    return { ok: true, isPublicShare };
  }

  return { ok: false, error: `UNKNOWN_ACTION: ${action}` };
};
