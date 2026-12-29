// Simulateur Apple TV d'un Mac Intel seulement : AetherEngine fournit libdovi (métadonnées Dolby Vision) pour l'Apple TV
// et pour le simulateur des Mac Apple Silicon, pas pour celui-ci. Ces fonctions vides disent « rien à lire » : le film
// est lu sans Dolby Vision, que le simulateur n'affiche pas. Rien de ce fichier n'est compilé pour une vraie Apple TV.
#include <TargetConditionals.h>
#if TARGET_OS_SIMULATOR && defined(__x86_64__)
#include <stddef.h>
#include <stdint.h>

void *dovi_parse_unspec62_nalu(const uint8_t *data, size_t size) { return NULL; }
void *dovi_parse_itu_t35_dovi_metadata_obu(const uint8_t *data, size_t size) { return NULL; }
const char *dovi_rpu_get_error(const void *rpu) { return "libdovi absent du simulateur"; }
const void *dovi_rpu_get_header(const void *rpu) { return NULL; }
const void *dovi_rpu_get_vdr_dm_data(const void *rpu) { return NULL; }
const void *dovi_write_unspec62_nalu(void *rpu) { return NULL; }
int32_t dovi_convert_rpu_with_mode(void *rpu, uint8_t mode) { return -1; }
void dovi_data_free(const void *data) {}
void dovi_rpu_free(void *rpu) {}
void dovi_rpu_free_header(const void *header) {}
void dovi_rpu_free_vdr_dm_data(const void *data) {}
#endif
