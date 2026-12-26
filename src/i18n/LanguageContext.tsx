import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  TRANSLATIONS,
  type AppLanguage,
  type TranslationDict,
} from './translations';

interface LanguageContextValue {
  lang: AppLanguage;
  setLang: (lang: AppLanguage) => void;
  t: TranslationDict;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'en',
  setLang: () => {},
  t: TRANSLATIONS.en,
});

interface LanguageProviderProps {
  lang: AppLanguage;
  setLang: (lang: AppLanguage) => void;
  children: ReactNode;
}

export function LanguageProvider({ lang, setLang, children }: LanguageProviderProps) {
  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      setLang,
      t: TRANSLATIONS[lang],
    }),
    [lang, setLang]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useI18n(): LanguageContextValue {
  return useContext(LanguageContext);
}
