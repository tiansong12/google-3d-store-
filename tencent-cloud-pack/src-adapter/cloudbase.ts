/**
 * 腾讯云 CloudBase 客户端 SDK 适配层（替换原 src/lib/firebase.ts）
 * 使用前安装：npm install @cloudbase/js-sdk
 * 环境变量（.env）：VITE_TCB_ENV_ID=你的CloudBase环境ID
 */
import cloudbase from '@cloudbase/js-sdk';

const ENV_ID = import.meta.env.VITE_TCB_ENV_ID || '';

export const tcbApp = cloudbase.init({
  env: ENV_ID,
});

export const tcbAuth = tcbApp.auth({
  persistence: 'local',
});

export const tcbDb = tcbApp.database();

export interface AppUser {
  uid: string;
  email?: string;
  displayName?: string;
  isAnonymous: boolean;
}

/**
 * 免登录访客初始化：用于手机端打开分享链接 ?store=xxx&share=1
 * CloudBase 需在控制台「身份认证」开启【匿名登录】以支持免登录读取公开集合
 */
export async function ensureVisitorSession(): Promise<AppUser | null> {
  let state = await tcbAuth.getLoginState();
  if (!state) {
    await tcbAuth.anonymousAuthProvider().signIn();
    state = await tcbAuth.getLoginState();
  }
  if (!state?.user) return null;
  return {
    uid: state.user.uid,
    email: state.user.email || undefined,
    displayName: state.user.nickName || undefined,
    isAnonymous: state.loginType === 'ANONYMOUS',
  };
}

/**
 * 管理员账号密码登录（也支持替换为企业微信 OAuth / 自定义登录票据）
 */
export async function signInAdminWithPassword(email: string, password: string): Promise<AppUser> {
  await tcbAuth.signInWithEmailAndPassword(email, password);
  const state = await tcbAuth.getLoginState();
  if (!state?.user) throw new Error('登录状态获取失败');
  return {
    uid: state.user.uid,
    email: state.user.email || email,
    displayName: state.user.nickName || email.split('@')[0],
    isAnonymous: false,
  };
}

export async function signOutAdmin(): Promise<void> {
  await tcbAuth.signOut();
  // 退出后切回匿名只读会话，确保页面仍可浏览公开门店
  await ensureVisitorSession();
}
