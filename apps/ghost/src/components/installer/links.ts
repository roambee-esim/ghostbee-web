/** Official GrapheneOS pages the installer links to (checked on grapheneos.org, 2026-11-29). */
export const OFFICIAL_INSTALLER = 'https://grapheneos.org/install/web';
export const OFFICIAL_VERIFY = 'https://grapheneos.org/install/web#verifying-installation';
export const OFFICIAL_OEM = 'https://grapheneos.org/install/web#disabling-oem-unlocking';
export const AUDITOR_TUTORIAL = 'https://attestation.app/tutorial';

/**
 * Installer sub-steps, in order (the `os` step of the setup wizard). After `lock` (optional) the
 * wizard goes on to its "Set up the phone" bridge step (src/components/appkit/wizard.ts).
 */
export const STEPS = ['check', 'connect', 'unlock', 'download', 'install', 'lock'] as const;
export type StepId = (typeof STEPS)[number];
