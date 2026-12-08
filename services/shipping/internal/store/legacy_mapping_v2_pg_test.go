package store

import (
	"context"
	"io/fs"
	"reflect"
	"testing"

	"github.com/nexusmart/core/services/shipping/internal/address"
	"github.com/nexusmart/core/services/shipping/migrations"
)

// TestPGStore_LegacyMappingsV2MigrationAndSeed verifies migration 000012 upgrading a pre-v2 DB
// (including duplicate pre-v2 Hue code tuples), seeding all 10,633 nationwide NSO rows,
// idempotent re-runs via CatalogChecksum, and merge_scope CHECK enforcement.
// Automatically skips when TEST_SHIPPING_DB_URL is unset.
func TestPGStore_LegacyMappingsV2MigrationAndSeed(t *testing.T) {
	pool := openIsolatedShippingTestPool(t)
	ctx := context.Background()

	// Apply migrations 000001..000011 first to simulate an existing production DB before v2.
	if _, err := pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)
	`); err != nil {
		t.Fatalf("create schema_migrations: %v", err)
	}
	preV2Migrations := []string{
		"000001_init.sql",
		"000002_return_shipments.sql",
		"000003_shipping_ops.sql",
		"000004_return_recreate_index.sql",
		"000005_shop_freeship_settings.sql",
		"000006_outbox_lease.sql",
		"000007_w3b_wards_and_shipment_jobs.sql",
		"000008_w3b3_shipment_label_fields.sql",
		"000009_carrier_display_names.sql",
		"000010_shipment_order_code.sql",
		"000011_shipment_poll_lease.sql",
	}
	for _, fname := range preV2Migrations {
		raw, err := fs.ReadFile(migrations.FS, fname)
		if err != nil {
			t.Fatalf("read %s: %v", fname, err)
		}
		if _, err := pool.Exec(ctx, string(raw)); err != nil {
			t.Fatalf("exec %s: %v", fname, err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING`, fname); err != nil {
			t.Fatalf("record %s: %v", fname, err)
		}
	}

	// Insert pre-v2 rows including the duplicate Hue code tuple (46, '', '', 19753) from old data.go:534-535.
	if _, err := pool.Exec(ctx, `
		INSERT INTO provinces (code, name, name_norm, region, ghn_province_id)
		VALUES ('46', 'Thành phố Huế', 'thanh pho hue', 'central', 223);
		INSERT INTO wards (code, province_code, name, name_norm, cod_supported, is_active)
		VALUES ('19753', '46', 'Phường Phú Xuân', 'phuong phu xuan', TRUE, TRUE);
		INSERT INTO legacy_address_mappings (
			legacy_province, legacy_province_norm, legacy_district, legacy_district_norm,
			legacy_ward, legacy_ward_norm, province_code, ward_code,
			legacy_province_code, legacy_district_code, legacy_ward_code
		) VALUES
			('Tỉnh Thừa Thiên Huế', 'thua thien hue', '', '', '', '', '46', '19753', '46', '', ''),
			('Thành phố Huế', 'hue', '', '', '', '', '46', '19753', '46', '', '');
	`); err != nil {
		t.Fatalf("seed pre-v2 duplicate Hue rows: %v", err)
	}

	st := NewPGStore(pool)
	if err := st.MigrateAndSeed(ctx); err != nil {
		t.Fatalf("MigrateAndSeed upgrading to 000012 failed: %v", err)
	}
	if err := st.MigrateAndSeed(ctx); err != nil {
		t.Fatalf("second MigrateAndSeed (idempotent checksum skip) failed: %v", err)
	}

	var count int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM legacy_address_mappings`).Scan(&count); err != nil {
		t.Fatalf("count legacy_address_mappings: %v", err)
	}
	if count != len(address.LegacyMappings()) || count != 10633 {
		t.Fatalf("seeded legacy_address_mappings count = %d, want 10633", count)
	}

	var hasOldUnique, hasNewUnique bool
	if err := pool.QueryRow(ctx, `
		SELECT
			EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=current_schema() AND t.relname='legacy_address_mappings' AND c.conname='uq_legacy_address_norm'),
			EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=current_schema() AND t.relname='legacy_address_mappings' AND c.conname='uq_legacy_address_codes_target')
	`).Scan(&hasOldUnique, &hasNewUnique); err != nil {
		t.Fatalf("check constraints: %v", err)
	}
	if hasOldUnique || !hasNewUnique {
		t.Fatalf("constraints mismatch: hasOldUnique=%v hasNewUnique=%v", hasOldUnique, hasNewUnique)
	}

	// CHECK constraint must reject invalid merge_scope values.
	if _, err := pool.Exec(ctx, `
		INSERT INTO legacy_address_mappings (
			legacy_province, legacy_province_norm, province_code, ward_code,
			legacy_province_code, legacy_district_code, legacy_ward_code, merge_scope
		) VALUES ('Test', 'test', '46', '19753', '99', '999', '99999', 'BOGUS')
	`); err == nil {
		t.Fatalf("expected CHECK constraint error for invalid merge_scope")
	}
}

// TestPGStore_MapLegacyAddressV2Parity verifies PGStore.MapLegacyAddress returns exact parity
// with in-memory address.MapLegacyAddress across 1:1, 1:N split, PARTIAL_ALL_POP, homonym,
// false-prefix, island, and pre-2025 dissolved ward cases.
func TestPGStore_MapLegacyAddressV2Parity(t *testing.T) {
	pool := openIsolatedShippingTestPool(t)
	ctx := context.Background()

	st := NewPGStore(pool)
	if err := st.MigrateAndSeed(ctx); err != nil {
		t.Fatalf("MigrateAndSeed: %v", err)
	}

	cases := []struct {
		name             string
		prov, dist, ward string
	}{
		{"Linh Trung 1:1", "Thành phố Hồ Chí Minh", "Thành phố Thủ Đức", "Phường Linh Trung"},
		{"Phuong 1 Binh Thanh 1:1", "TP.HCM", "Quận Bình Thạnh", "Phường 1"},
		{"Lang Thuong 1:1", "Thành phố Hà Nội", "Quận Đống Đa", "Phường Láng Thượng"},
		{"Dai Mo 5-way split", "Thành phố Hà Nội", "Quận Nam Từ Liêm", "Phường Đại Mỗ"},
		{"Thong Nhat PARTIAL_ALL_POP", "Tỉnh Hải Dương", "Huyện Gia Lộc", "Xã Thống Nhất"},
		{"Missing district homonym", "TP.HCM", "", "Phường 1"},
		{"Same-district diacritic accented", "Tỉnh Yên Bái", "Huyện Trấn Yên", "Xã Minh Quán"},
		{"Same-district diacritic ASCII", "Yen Bai", "Tran Yen", "Minh Quan"},
		{"Same-district unit-type bare", "Tỉnh Lai Châu", "Huyện Mường Tè", "Mường Tè"},
		{"False-prefix ASCII ward", "Ha Noi", "Dong Da", "Phuong Mai"},
		{"Island district Con Co", "Tỉnh Quảng Trị", "Huyện Cồn Cỏ", ""},
		{"Pre-2025 dissolved with district", "Thành phố Đà Nẵng", "Quận Hải Châu", "Phường Hải Châu 1"},
		{"Pre-2025 dissolved without district", "Thành phố Đà Nẵng", "", "Phường Hải Châu 1"},
		{"TTH province alias", "TTH", "", ""},
		{"Unknown province", "Atlantis", "", ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			want := address.MapLegacyAddress(tc.prov, tc.dist, tc.ward)
			got, err := st.MapLegacyAddress(ctx, tc.prov, tc.dist, tc.ward)
			if err != nil {
				t.Fatalf("PGStore.MapLegacyAddress(%q, %q, %q): %v", tc.prov, tc.dist, tc.ward, err)
			}
			if !reflect.DeepEqual(*got, want) {
				t.Fatalf("PGStore parity mismatch for (%q, %q, %q):\ngot:  %+v\nwant: %+v", tc.prov, tc.dist, tc.ward, *got, want)
			}
		})
	}
}
