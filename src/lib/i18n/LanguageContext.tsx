import React, { createContext, useContext, useEffect, useState } from 'react'
import i18n, { STORAGE_KEY, supportedLanguages } from './index'

interface LanguageContextType {
  currentLanguage: string
  setCurrentLanguage: (language: string) => void
  supportedLanguages: string[]
}

const LanguageContext = createContext<LanguageContextType>({
  currentLanguage: 'en',
  setCurrentLanguage: () => {},
  supportedLanguages,
})

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentLanguage, setCurrentLanguageState] = useState(i18n.language)

  const setCurrentLanguage = (language: string) => {
    setCurrentLanguageState(language)
    i18n.changeLanguage(language)
    localStorage.setItem(STORAGE_KEY, language)
  }

  // Keep <html lang/dir> in step with the UI language so assistive tech
  // pronounces it correctly and Arabic reads right to left (WCAG 3.1.1).
  useEffect(() => {
    const apply = (language: string) => {
      const root = document.documentElement
      root.lang = language || 'en'
      root.dir = i18n.dir(language)
    }
    apply(i18n.language)
    i18n.on('languageChanged', apply)
    return () => { i18n.off('languageChanged', apply) }
  }, [currentLanguage])

  return (
    <LanguageContext.Provider value={{ currentLanguage, setCurrentLanguage, supportedLanguages }}>
      {children}
    </LanguageContext.Provider>
  )
}

export const useLanguage = (): LanguageContextType => useContext(LanguageContext)

export const languageNames: Record<string, string> = {
  en: 'English',
  es: 'Español',
  fr: 'Français',
  zh: '中文',
  hi: 'हिन्दी',
  ar: 'العربية',
  pt: 'Português',
  bn: 'বাংলা',
  ru: 'Русский',
  id: 'Bahasa Indonesia',
  ja: '日本語',
  pl: 'Polski',
}
