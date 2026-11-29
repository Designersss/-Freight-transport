export const signupPaths = {
  email: "/signup",
  waiting: "/signup/wait",
  confirmation: "/signup/confirm",
  role: "/signup/role",
  profile: "/signup/profile",
  username: "/signup/username",
  telegram: "/signup/telegram",
} as const;

export type SignupStep = keyof typeof signupPaths;
export type EmailStep = Exclude<SignupStep, "telegram">;
export type ProfileStep = "role" | "profile" | "username";
export const profileSteps: ProfileStep[] = ["role", "profile", "username"];

export function isProfileStep(step: SignupStep): step is ProfileStep {
  return step === "role" || step === "profile" || step === "username";
}

export function signupStep(pathname: string): SignupStep {
  switch (pathname) {
    case signupPaths.waiting:
      return "waiting";
    case signupPaths.confirmation:
      return "confirmation";
    case signupPaths.role:
      return "role";
    case signupPaths.profile:
      return "profile";
    case signupPaths.username:
      return "username";
    case signupPaths.telegram:
      return "telegram";
    default:
      return "email";
  }
}

export const signupTitles = {
  email: "signupTitle",
  waiting: "verificationTitle",
  confirmation: "registrationChecking",
  role: "roleTitle",
  profile: "signupProfileTitle",
  username: "usernameTitle",
  telegram: "telegramBotDraft",
} as const;
