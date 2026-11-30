import type { Role } from "./results.js";

const ru = {
  welcome:
    "MOVARO · Управление спецтехникой\n\nДобро пожаловать! 👋\nСоздайте аккаунт или откройте сайт.\n\nВыберите действие ниже.",
  registerMenu: "➕ Создать аккаунт",
  about: "ℹ️ О сервисе",
  aboutText:
    "MOVARO · О сервисе\n\nПлатформа для управления арендой спецтехники.\nРаботайте с единым аккаунтом на сайте и в Telegram.",
  back: "⬅️ Назад",
  register: "Зарегистрироваться",
  signIn: "Войти",
  accountExists: "У вас уже есть аккаунт MOVARO. Продолжить вход?",
  accountMissing: "Аккаунт MOVARO не найден. Хотите зарегистрироваться?",
  accountUnavailable: "Вход в этот аккаунт недоступен. Обратитесь в поддержку.",
  alreadyRegistered:
    "MOVARO · Личный кабинет\n\n✅ Аккаунт активен.\nОткройте MOVARO и войдите через Telegram на сайте.",
  website: "Открыть MOVARO",
  share: "Поделитесь своим номером телефона через кнопку ниже.",
  contact: "Поделиться номером",
  invalidContact: "Нужен ваш собственный контакт, отправленный по кнопке.",
  unavailable: "Запрос недействителен или истёк. Начните заново.",
  approve: "Подтвердить и вернуться на сайт",
  reject: "Отклонить",
  chat: "Продолжить регистрацию в чате",
  webResume:
    "Чтобы продолжить на сайте, откройте регистрацию и подтвердите новый запрос Telegram. Команда /web доступна на любом шаге.",
  login: "Вход",
  registration: "Регистрация",
  registrationTitle: "MOVARO · Регистрация",
  registrationProgress:
    "Данные сохраняются автоматически. ✓ — заполнено, ○ — требуется ввод. Выберите поле или продолжите регистрацию.",
  securityCode: "Код подтверждения",
  link: "Привязка Telegram",
  verify: "Проверьте код на сайте. Не подтверждайте чужой запрос.",
  return: "Откройте ссылку в исходном браузере. Никому её не пересылайте.",
  rejected: "Запрос отклонён.",
  startAgain: "Продолжите через /start.",
  firstName: "Введите имя.",
  lastName: "Введите фамилию.",
  birthDate: "Введите дату рождения в формате ГГГГ-ММ-ДД.",
  companyName: "Введите название компании.",
  regions: "Выберите один или несколько регионов выполнения работ.",
  editRegions: "Регионы выполнения работ",
  selectedRegions: "Выбрано регионов:",
  previousRegions: "← Предыдущая страница",
  nextRegions: "Следующая страница →",
  searchRegions: "Поиск региона",
  regionQuery: "Введите название региона или его часть.",
  allRegions: "Все регионы",
  confirmRegions: "Продолжить",
  noRegions: "Регионы не найдены.",
  unavailableRegions: "Некоторые выбранные регионы больше недоступны.",
  clearUnavailableRegions: "Убрать недоступные регионы",
  role: "Выберите роль.",
  username: "Введите username (латиница, цифры и подчёркивание, 3–32 символа).",
  editFirstName: "Имя",
  editLastName: "Фамилия",
  editBirthDate: "Дата рождения",
  editCompanyName: "Компания",
  editRole: "Роль",
  editUsername: "Username",
  summary: "Проверьте данные перед созданием аккаунта:",
  complete: "Создать аккаунт",
  cancel: "Отменить регистрацию",
  cancelled: "Регистрация отменена.",
  created:
    "Аккаунт создан. Для входа на сайт начните новую авторизацию через Telegram.",
  conflict: "Не удалось создать аккаунт. Проверьте данные или войдите на сайт.",
  usernameTaken: "Username занят. Выберите другой.",
  invalid: "Данные не приняты. Проверьте формат и повторите.",
  switch: "Продолжить заполнение в Telegram",
  webActive:
    "Регистрация открыта на сайте. Чтобы редактировать здесь, переключите канал.",
  company: "Владелец компании",
  dispatcher: "Диспетчер",
  driver: "Водитель",
  error: "Не удалось выполнить запрос. Попробуйте /start.",
};
const en: typeof ru = {
  welcome:
    "MOVARO · Equipment management\n\nWelcome! 👋\nCreate an account or open the website.\n\nChoose an action below.",
  registerMenu: "➕ Create account",
  about: "ℹ️ About",
  aboutText:
    "MOVARO · About\n\nA platform for managing equipment rentals.\nUse one account on the website and in Telegram.",
  back: "⬅️ Back",
  register: "Register",
  signIn: "Sign in",
  accountExists: "You already have a MOVARO account. Continue signing in?",
  accountMissing: "No MOVARO account found. Would you like to register?",
  accountUnavailable:
    "Sign-in is unavailable for this account. Contact support.",
  alreadyRegistered:
    "MOVARO · Account\n\n✅ Account active.\nOpen MOVARO and sign in with Telegram on the website.",
  website: "Open MOVARO",
  share: "Share your own phone number using the button below.",
  contact: "Share phone number",
  invalidContact: "Use the button to share your own contact.",
  unavailable: "This request is invalid or has expired. Start again.",
  approve: "Confirm and return to website",
  reject: "Reject",
  chat: "Continue registration in chat",
  webResume:
    "To continue on the website, open registration and confirm a new Telegram request. Use /web at any step.",
  login: "Sign in",
  registration: "Registration",
  registrationTitle: "MOVARO · Registration",
  registrationProgress:
    "Your details are saved automatically. ✓ — complete, ○ — incomplete. Select a field or continue registration.",
  securityCode: "Confirmation code",
  link: "Link Telegram",
  verify:
    "Check the code on the website. Never approve someone else's request.",
  return: "Open this link in the original browser. Never forward it.",
  rejected: "Request rejected.",
  startAgain: "Continue with /start.",
  firstName: "Enter your first name.",
  lastName: "Enter your last name.",
  birthDate: "Enter your date of birth as YYYY-MM-DD.",
  companyName: "Enter your company name.",
  regions: "Select one or more work regions.",
  editRegions: "Work regions",
  selectedRegions: "Regions selected:",
  previousRegions: "← Previous page",
  nextRegions: "Next page →",
  searchRegions: "Search regions",
  regionQuery: "Enter all or part of a region name.",
  allRegions: "All regions",
  confirmRegions: "Continue",
  noRegions: "No regions found.",
  unavailableRegions: "Some selected regions are no longer available.",
  clearUnavailableRegions: "Remove unavailable regions",
  role: "Choose your role.",
  username:
    "Enter a username (Latin letters, numbers and underscores, 3–32 characters).",
  editFirstName: "First name",
  editLastName: "Last name",
  editBirthDate: "Date of birth",
  editCompanyName: "Company",
  editRole: "Role",
  editUsername: "Username",
  summary: "Review your details before creating the account:",
  complete: "Create account",
  cancel: "Cancel registration",
  cancelled: "Registration cancelled.",
  created:
    "Account created. To sign in on the website, start a new Telegram sign-in.",
  conflict:
    "Could not create the account. Check your details or sign in on the website.",
  usernameTaken: "Username is taken. Choose another.",
  invalid: "The data was not accepted. Check the format and try again.",
  switch: "Continue editing in Telegram",
  webActive:
    "Registration is open on the website. Switch channels to edit here.",
  company: "Company owner",
  dispatcher: "Dispatcher",
  driver: "Driver",
  error: "Request failed. Try /start.",
};
export const messages = { ru, en };
export function roleLabel(locale: "ru" | "en", role: Role): string {
  const m = messages[locale];
  return role === "COMPANY_OWNER"
    ? m.company
    : role === "DISPATCHER"
      ? m.dispatcher
      : m.driver;
}
