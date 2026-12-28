import { ITranslationFunction } from '../types';
import Logger from './Logger';

const log = new Logger('TranslatorWithFallback');

/**
 * Performs localizations with a custom fallback strategy: It tries all the
 * namespaces specified in the tryLocalize(...) call or in the constructor (in
 * the order of the list). If no localization was found, it will fallback to the
 * source string passed to tryLocalize.
 */
export default class TranslatorWithFallback {
    /**
     *
     */
    constructor(
        private translationCallback: ITranslationFunction,
        private namespaces: string[] = []
    ) {}

    /**
     * Tries localizing the key. If it fails (indicated by the fact that the key
     * is part of the localized string), it will return the original source
     * string. Tries through all the namespaces specified before falling back.
     * @param key the key to look up the translation in the i18n data
     * @param sourceString the original English string received from the Hub
     * @param language the desired language
     * @param namespaces (optional) the namespaces to try. Will default to the
     * namespaces passed into the constructor if unspecified.
     * @returns the localized string or the original English source string
     */
    public tryLocalize(
        key: string,
        sourceString: string,
        language: string,
        namespaces?: string[]
    ): string {
        log.debug(`Trying to localize key ${key} into ${language}`);
        for (const namespace of namespaces ?? this.namespaces) {
            log.debug(`Trying namespace ${namespace}`);
            const localized = this.translationCallback(
                `${namespace}:${key}`,
                language
            );

            if (!localized.includes(key)) {
                log.debug(`Successfully localized to ${localized}`);
                return localized;
            }
        }
        log.debug(`Falling back to default string: ${sourceString}`);
        return sourceString;
    }

    /**
     * Looks up a library field using the Hub generator's key convention,
     * then checks custom dictionaries that used the old, partial replacements.
     * @param machineName the unmodified library machine name
     * @param field the field to translate
     * @param source the original text or a single keyword
     * @param language the desired language
     * @returns the translation or the original text
     */
    public tryLocalizeLibraryField(
        machineName: string,
        field: 'title' | 'summary' | 'description' | 'keywords',
        source: string,
        language: string
    ): string {
        const prefix = `${machineName.replaceAll('.', '_')}.${field}`;
        const keyword = field === 'keywords';
        const key = keyword
            ? `${prefix}.${source.replaceAll(' ', '_')}`
            : prefix;
        const translated = this.tryLocalize(key, key, language);
        if (translated !== key) {
            return translated;
        }

        const legacyPrefix = `${machineName.replace('.', '_')}.${field}`;
        const legacyKey = keyword
            ? `${legacyPrefix}.${source.replace('_', ' ')}`
            : legacyPrefix;
        if (keyword) {
            const spaced = `${prefix}.${source.replaceAll('_', ' ')}`;
            if (spaced !== key && spaced !== legacyKey) {
                const result = this.tryLocalize(spaced, spaced, language);
                if (result !== spaced) {
                    return result;
                }
            }
        }
        return legacyKey === key
            ? source
            : this.tryLocalize(legacyKey, source, language);
    }
}
