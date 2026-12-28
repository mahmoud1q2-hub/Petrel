-- =====================================================================
-- Smart Assets Management System (Smart CMMS)
-- MySQL 8.0.16+ DDL  |  ERD Revision 2.0  |  42 tables
-- Engine: InnoDB, charset utf8mb4 (Arabic supported)
-- Run:  mysql -u root -p < smart_cmms_schema_mysql.sql
-- NOTE: CHECK constraints are only enforced from MySQL 8.0.16.
-- =====================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE DATABASE IF NOT EXISTS smart_cmms
    CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE smart_cmms;

-- ---------------------------------------------------------------------
-- 0. PLANTS (one row per factory; every asset, spare part and person belongs to one)
-- ---------------------------------------------------------------------
CREATE TABLE plant (
    plant_id    INT AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(150) NOT NULL UNIQUE,
    code        VARCHAR(30)  NOT NULL UNIQUE,
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 1. USERS & ACTIVITY TRACKING
-- (ENUM types are inline in MySQL: there is no CREATE TYPE)
-- ---------------------------------------------------------------------
CREATE TABLE `role` (
    role_id      INT AUTO_INCREMENT PRIMARY KEY,
    name         VARCHAR(50)  NOT NULL UNIQUE,
    description  VARCHAR(255)
) ENGINE=InnoDB;

CREATE TABLE app_user (
    user_id            INT AUTO_INCREMENT PRIMARY KEY,
    role_id            INT          NOT NULL,
    plant_id           INT          NULL,                 -- NULL = platform administrator (all plants)
    full_name          VARCHAR(150) NOT NULL,
    username           VARCHAR(50)  NOT NULL UNIQUE,
    password_hash      VARCHAR(255) NOT NULL,
    email              VARCHAR(255) NOT NULL UNIQUE,
    status             ENUM('active','inactive','suspended') NOT NULL DEFAULT 'active',
    preferred_language ENUM('en','ar') NOT NULL DEFAULT 'en',
    created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (role_id)  REFERENCES `role`(role_id),
    FOREIGN KEY (plant_id) REFERENCES plant(plant_id)
) ENGINE=InnoDB;

CREATE TABLE technician (
    user_id             INT PRIMARY KEY,
    specialization      VARCHAR(100),
    availability_status ENUM('available','busy','off_duty','on_leave') NOT NULL DEFAULT 'available',
    FOREIGN KEY (user_id) REFERENCES app_user(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE audit_log (
    log_id             BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id            INT,
    username_attempted VARCHAR(50),
    event_type         VARCHAR(50) NOT NULL,
    entity_type        VARCHAR(50),
    entity_id          BIGINT,
    outcome            ENUM('success','failure') NOT NULL,
    details            TEXT,
    ip_address         VARCHAR(45),
    created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES app_user(user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE notification (
    notification_id   BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id           INT NOT NULL,
    title             VARCHAR(200) NOT NULL,
    message           TEXT NOT NULL,
    notification_type ENUM('sensor_alert','failure_risk','work_order_assigned',
                           'work_order_update','low_stock_reorder','pm_due') NOT NULL,
    is_read           BOOLEAN NOT NULL DEFAULT FALSE,
    created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES app_user(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 2. ASSET MANAGEMENT
-- ---------------------------------------------------------------------
CREATE TABLE asset_family (
    family_id       INT AUTO_INCREMENT PRIMARY KEY,
    family_name     VARCHAR(100) NOT NULL UNIQUE,
    description     TEXT,
    typical_sensors VARCHAR(255),
    model_type      ENUM('failure_prediction','rul_prediction','risk_scoring','demand_forecast'),
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE asset (
    asset_id          INT AUTO_INCREMENT PRIMARY KEY,
    plant_id          INT NOT NULL,
    name              VARCHAR(150) NOT NULL,
    category          VARCHAR(100),
    family_id         INT,
    qr_code           VARCHAR(100) UNIQUE,
    status            ENUM('operational','under_maintenance','out_of_service','decommissioned')
                      NOT NULL DEFAULT 'operational',
    install_date      DATE,
    location          VARCHAR(150),
    operational_hours DECIMAL(12,2) NOT NULL DEFAULT 0,
    manufacturer      VARCHAR(100),
    model             VARCHAR(100),
    serial_number     VARCHAR(100),
    ai_equipment_type ENUM('engine','pump','compressor') NULL,   -- which ML model scores this asset
    registered_by     INT,
    created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_asset_hours CHECK (operational_hours >= 0),
    INDEX idx_asset_plant (plant_id),
    FOREIGN KEY (plant_id)      REFERENCES plant(plant_id),
    FOREIGN KEY (family_id)     REFERENCES asset_family(family_id),
    FOREIGN KEY (registered_by) REFERENCES app_user(user_id)
) ENGINE=InnoDB;

CREATE TABLE asset_component (
    component_id   INT AUTO_INCREMENT PRIMARY KEY,
    asset_id       INT NOT NULL,
    component_name VARCHAR(150) NOT NULL,
    component_type VARCHAR(100),
    serial_number  VARCHAR(100),
    install_date   DATE,
    status         ENUM('active','worn','failed','replaced') NOT NULL DEFAULT 'active',
    created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (asset_id) REFERENCES asset(asset_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 3. IOT CONDITION MONITORING
-- ---------------------------------------------------------------------
CREATE TABLE iot_sensor (
    sensor_id    INT AUTO_INCREMENT PRIMARY KEY,
    asset_id     INT NOT NULL,
    device_code  VARCHAR(100) NOT NULL UNIQUE,
    sensor_type  VARCHAR(50)  NOT NULL,
    unit         VARCHAR(20),
    status       ENUM('active','inactive','faulty') NOT NULL DEFAULT 'active',
    installed_at DATETIME,
    created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (asset_id) REFERENCES asset(asset_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE sensor_threshold (
    sensor_id     INT PRIMARY KEY,
    warning_low   DECIMAL(14,4),
    warning_high  DECIMAL(14,4),
    critical_low  DECIMAL(14,4),
    critical_high DECIMAL(14,4),
    updated_by    INT,
    updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (sensor_id)  REFERENCES iot_sensor(sensor_id) ON DELETE CASCADE,
    FOREIGN KEY (updated_by) REFERENCES app_user(user_id)
) ENGINE=InnoDB;

CREATE TABLE sensor_reading (
    reading_id  BIGINT AUTO_INCREMENT PRIMARY KEY,
    sensor_id   INT NOT NULL,
    `value`     DECIMAL(14,4) NOT NULL,
    recorded_at DATETIME NOT NULL,
    received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (sensor_id) REFERENCES iot_sensor(sensor_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE sensor_feature (
    feature_id    BIGINT AUTO_INCREMENT PRIMARY KEY,
    reading_id    BIGINT NOT NULL,
    feature_name  VARCHAR(100) NOT NULL,
    feature_value DECIMAL(14,4),
    created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (reading_id) REFERENCES sensor_reading(reading_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE sensor_alert (
    alert_id         INT AUTO_INCREMENT PRIMARY KEY,
    reading_id       BIGINT NOT NULL UNIQUE,
    alert_level      ENUM('warning','critical') NOT NULL,
    breach_direction ENUM('below_low','above_high') NOT NULL,
    threshold_value  DECIMAL(14,4),
    status           ENUM('open','acknowledged','resolved') NOT NULL DEFAULT 'open',
    created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (reading_id) REFERENCES sensor_reading(reading_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 4. AI MODELS
-- ---------------------------------------------------------------------
CREATE TABLE ai_model (
    model_id                 INT AUTO_INCREMENT PRIMARY KEY,
    family_id                INT,
    model_name               VARCHAR(100) NOT NULL,
    model_type               ENUM('failure_prediction','rul_prediction','risk_scoring','demand_forecast') NOT NULL,
    algorithm                VARCHAR(100),
    version                  VARCHAR(30) NOT NULL,
    accuracy                 DECIMAL(5,4),             -- display only
    status                   ENUM('active','inactive','retired') NOT NULL DEFAULT 'inactive',
    trained_date             DATE,
    deployed_at              DATETIME,
    target_definition        TEXT,                     -- e.g. P(RUL <= 30 cycles)
    prediction_horizon_value DECIMAL(12,2),
    prediction_horizon_unit  VARCHAR(20),
    created_at               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE (model_name, version),
    CONSTRAINT chk_ai_model_accuracy CHECK (accuracy IS NULL OR accuracy BETWEEN 0 AND 1),
    FOREIGN KEY (family_id) REFERENCES asset_family(family_id)
) ENGINE=InnoDB;

CREATE TABLE ai_model_feature (
    feature_id           INT AUTO_INCREMENT PRIMARY KEY,
    model_id             INT NOT NULL,
    feature_name         VARCHAR(100) NOT NULL,
    unit                 VARCHAR(30),
    is_required          BOOLEAN NOT NULL DEFAULT TRUE,
    missing_value_policy VARCHAR(20) NOT NULL DEFAULT 'reject',
    validation_rule      JSON,                         -- jsonb -> JSON
    created_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (model_id, feature_name),
    CONSTRAINT chk_missing_policy CHECK (missing_value_policy IN ('reject','impute','mask')),
    FOREIGN KEY (model_id) REFERENCES ai_model(model_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE model_evaluation_metric (
    metric_id       INT AUTO_INCREMENT PRIMARY KEY,
    model_id        INT NOT NULL,
    dataset_split   VARCHAR(20),
    dataset_version VARCHAR(100),
    metric_name     VARCHAR(50) NOT NULL,
    metric_value    DECIMAL(12,6) NOT NULL,
    evaluated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    notes           TEXT,
    FOREIGN KEY (model_id) REFERENCES ai_model(model_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 5. AI ENGINE
-- ---------------------------------------------------------------------
CREATE TABLE failure_prediction (
    prediction_id          INT AUTO_INCREMENT PRIMARY KEY,
    asset_id               INT NOT NULL,
    model_id               INT NOT NULL,
    failure_probability    DECIMAL(5,4) NOT NULL,
    warning_level          ENUM('low','medium','high','critical'),
    predicted_failure_date DATE,
    predicted_condition    VARCHAR(150),     -- Normal / Fault state
    predicted_fault_type   VARCHAR(100),     -- NULL unless labels support it
    predicted_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_failprob CHECK (failure_probability BETWEEN 0 AND 1),
    FOREIGN KEY (asset_id) REFERENCES asset(asset_id) ON DELETE CASCADE,
    FOREIGN KEY (model_id) REFERENCES ai_model(model_id)
) ENGINE=InnoDB;

CREATE TABLE rul_prediction (
    rul_id                 INT AUTO_INCREMENT PRIMARY KEY,
    asset_id               INT NOT NULL,
    component_id           INT,
    model_id               INT NOT NULL,
    remaining_hours        DECIMAL(12,2),    -- hour-based RUL only
    remaining_cycles       DECIMAL(12,2),
    threshold_probability  DECIMAL(5,4),
    threshold_value        DECIMAL(12,2),
    threshold_unit         VARCHAR(20),      -- cycles / hours
    is_end_of_life_flagged BOOLEAN NOT NULL DEFAULT FALSE,
    predicted_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_rul_prob CHECK (threshold_probability IS NULL OR threshold_probability BETWEEN 0 AND 1),
    FOREIGN KEY (asset_id)     REFERENCES asset(asset_id) ON DELETE CASCADE,
    FOREIGN KEY (component_id) REFERENCES asset_component(component_id) ON DELETE SET NULL,
    FOREIGN KEY (model_id)     REFERENCES ai_model(model_id)
) ENGINE=InnoDB;

CREATE TABLE risk_score (
    risk_id               INT AUTO_INCREMENT PRIMARY KEY,
    asset_id              INT NOT NULL,
    failure_prediction_id INT,
    rul_prediction_id     INT,
    model_id              INT,
    score                 DECIMAL(5,2) NOT NULL,
    severity              ENUM('low','medium','high','critical') NOT NULL,
    calculated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_risk_score CHECK (score BETWEEN 0 AND 100),
    FOREIGN KEY (asset_id)              REFERENCES asset(asset_id) ON DELETE CASCADE,
    FOREIGN KEY (failure_prediction_id) REFERENCES failure_prediction(prediction_id) ON DELETE SET NULL,
    FOREIGN KEY (rul_prediction_id)     REFERENCES rul_prediction(rul_id) ON DELETE SET NULL,
    FOREIGN KEY (model_id)              REFERENCES ai_model(model_id)
) ENGINE=InnoDB;

CREATE TABLE maintenance_recommendation (
    recommendation_id  INT AUTO_INCREMENT PRIMARY KEY,
    risk_id            INT NOT NULL,
    recommended_action TEXT NOT NULL,
    priority           ENUM('low','medium','high','critical') NOT NULL,
    status             ENUM('pending','approved','auto_approved','rejected') NOT NULL DEFAULT 'pending',
    reviewed_by        INT,
    reviewed_at        DATETIME,
    review_comment     TEXT,
    created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (risk_id)     REFERENCES risk_score(risk_id) ON DELETE CASCADE,
    FOREIGN KEY (reviewed_by) REFERENCES app_user(user_id)
) ENGINE=InnoDB;

-- Every ML prediction: the exact input, the raw model output and the model version that produced it.
CREATE TABLE ai_inference (
    inference_id   BIGINT AUTO_INCREMENT PRIMARY KEY,
    asset_id       INT NOT NULL,
    model_id       INT NOT NULL,
    equipment_type ENUM('engine','pump','compressor') NOT NULL,
    source         ENUM('manual','sensors','scan') NOT NULL,
    observed_at    DATETIME NULL,                 -- UTC, when the reading was taken (if supplied)
    received_at    DATETIME NOT NULL,             -- UTC, when Petrel received the result
    model_version  CHAR(64) NOT NULL,             -- SHA-256 of the model file
    input_json     JSON NOT NULL,
    output_json    JSON NOT NULL,
    risk_id        INT NULL,
    requested_by   INT NULL,
    latest_reading_id BIGINT NULL,                -- newest sensor reading this result used (live monitor)
    INDEX idx_inference_asset (asset_id, received_at),
    FOREIGN KEY (asset_id)     REFERENCES asset(asset_id) ON DELETE CASCADE,
    FOREIGN KEY (model_id)     REFERENCES ai_model(model_id),
    FOREIGN KEY (risk_id)      REFERENCES risk_score(risk_id) ON DELETE SET NULL,
    FOREIGN KEY (requested_by) REFERENCES app_user(user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- NOTE: MySQL forbids CHECK on columns that have FK referential actions,
-- so the two FKs below use the default RESTRICT (delete the insight first).
CREATE TABLE xai_insight (
    insight_id            INT AUTO_INCREMENT PRIMARY KEY,
    failure_prediction_id INT UNIQUE,
    rul_prediction_id     INT UNIQUE,
    explanation           TEXT,
    created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_xai_single_target CHECK (
        (failure_prediction_id IS NOT NULL) + (rul_prediction_id IS NOT NULL) = 1
    ),
    FOREIGN KEY (failure_prediction_id) REFERENCES failure_prediction(prediction_id),
    FOREIGN KEY (rul_prediction_id)     REFERENCES rul_prediction(rul_id)
) ENGINE=InnoDB;

CREATE TABLE xai_factor (
    factor_id           INT AUTO_INCREMENT PRIMARY KEY,
    insight_id          INT NOT NULL,
    factor_name         VARCHAR(100) NOT NULL,
    contribution_weight DECIMAL(8,4),
    observed_value      VARCHAR(100),
    FOREIGN KEY (insight_id) REFERENCES xai_insight(insight_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 6. MAINTENANCE & WORK ORDERS
-- ---------------------------------------------------------------------
CREATE TABLE maintenance_issue (
    issue_id    INT AUTO_INCREMENT PRIMARY KEY,
    asset_id    INT NOT NULL,
    reported_by INT NOT NULL,
    description TEXT NOT NULL,
    severity    ENUM('low','medium','high','critical') NOT NULL,
    photo_url   VARCHAR(500),
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (asset_id)    REFERENCES asset(asset_id) ON DELETE CASCADE,
    FOREIGN KEY (reported_by) REFERENCES app_user(user_id)
) ENGINE=InnoDB;

CREATE TABLE preventive_maintenance_schedule (
    pm_schedule_id INT AUTO_INCREMENT PRIMARY KEY,
    asset_id       INT NOT NULL,
    title          VARCHAR(200) NOT NULL,
    description    TEXT,
    schedule_type  ENUM('CALENDAR','OPERATING_HOURS') NOT NULL,
    interval_days  INT,
    interval_hours DECIMAL(12,2),
    start_date     DATE,
    end_date       DATE,
    next_due_date  DATE,
    next_due_hours DECIMAL(12,2),
    is_active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_by     INT,
    created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_pm_interval CHECK (
        (schedule_type = 'CALENDAR'        AND interval_days  IS NOT NULL) OR
        (schedule_type = 'OPERATING_HOURS' AND interval_hours IS NOT NULL)
    ),
    FOREIGN KEY (asset_id)   REFERENCES asset(asset_id) ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES app_user(user_id)
) ENGINE=InnoDB;

CREATE TABLE work_order (
    work_order_id         INT AUTO_INCREMENT PRIMARY KEY,
    asset_id              INT NOT NULL,
    maintenance_issue_id  INT UNIQUE,
    pm_schedule_id        INT,
    sensor_alert_id       INT UNIQUE,
    recommendation_id     INT UNIQUE,
    failure_prediction_id INT,
    title                 VARCHAR(200) NOT NULL,
    description           TEXT,
    priority              ENUM('low','medium','high','critical') NOT NULL DEFAULT 'medium',
    status                ENUM('open','assigned','in_progress','on_hold','completed','closed','cancelled')
                          NOT NULL DEFAULT 'open',
    due_date              DATE,
    created_by            INT,
    escalated_to          INT,
    escalated_at          DATETIME,
    created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at          DATETIME,
    closed_at             DATETIME,
    -- exactly ONE source; failure_prediction_id alone does NOT satisfy it
    CONSTRAINT chk_work_order_single_source CHECK (
        (maintenance_issue_id IS NOT NULL) + (pm_schedule_id IS NOT NULL) +
        (sensor_alert_id IS NOT NULL) + (recommendation_id IS NOT NULL) = 1
    ),
    FOREIGN KEY (asset_id)              REFERENCES asset(asset_id),
    FOREIGN KEY (maintenance_issue_id)  REFERENCES maintenance_issue(issue_id),
    FOREIGN KEY (pm_schedule_id)        REFERENCES preventive_maintenance_schedule(pm_schedule_id),
    FOREIGN KEY (sensor_alert_id)       REFERENCES sensor_alert(alert_id),
    FOREIGN KEY (recommendation_id)     REFERENCES maintenance_recommendation(recommendation_id),
    FOREIGN KEY (failure_prediction_id) REFERENCES failure_prediction(prediction_id),
    FOREIGN KEY (created_by)            REFERENCES app_user(user_id),
    FOREIGN KEY (escalated_to)          REFERENCES app_user(user_id)
) ENGINE=InnoDB;

CREATE TABLE work_order_assignment (
    assignment_id INT AUTO_INCREMENT PRIMARY KEY,
    work_order_id INT NOT NULL,
    technician_id INT NOT NULL,
    assigned_by   INT,
    status        ENUM('pending','accepted','rejected','reassigned') NOT NULL DEFAULT 'pending',
    assigned_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    responded_at  DATETIME,
    FOREIGN KEY (work_order_id) REFERENCES work_order(work_order_id) ON DELETE CASCADE,
    FOREIGN KEY (technician_id) REFERENCES technician(user_id),
    FOREIGN KEY (assigned_by)   REFERENCES app_user(user_id)
) ENGINE=InnoDB;

CREATE TABLE maintenance_task (
    task_id         INT AUTO_INCREMENT PRIMARY KEY,
    work_order_id   INT NOT NULL,
    sequence_no     INT NOT NULL,
    task_type       ENUM('inspection','repair','replacement','lubrication','cleaning','calibration','testing') NOT NULL,
    description     TEXT,
    status          ENUM('pending','in_progress','completed','skipped') NOT NULL DEFAULT 'pending',
    performed_by    INT,
    start_time      DATETIME,
    completion_time DATETIME,
    notes           TEXT,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (work_order_id, sequence_no),
    FOREIGN KEY (work_order_id) REFERENCES work_order(work_order_id) ON DELETE CASCADE,
    FOREIGN KEY (performed_by)  REFERENCES technician(user_id)
) ENGINE=InnoDB;

CREATE TABLE asset_health (
    health_id     BIGINT AUTO_INCREMENT PRIMARY KEY,
    asset_id      INT NOT NULL,
    component_id  INT,
    work_order_id INT,
    health_score  DECIMAL(5,2) NOT NULL,
    status        ENUM('good','warning','critical') NOT NULL,
    source        ENUM('ai_model','sensor','inspection','manual') NOT NULL,
    recorded_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_health_score CHECK (health_score BETWEEN 0 AND 100),
    FOREIGN KEY (asset_id)      REFERENCES asset(asset_id) ON DELETE CASCADE,
    FOREIGN KEY (component_id)  REFERENCES asset_component(component_id) ON DELETE SET NULL,
    FOREIGN KEY (work_order_id) REFERENCES work_order(work_order_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 7. INVENTORY & SPARE PARTS
-- ---------------------------------------------------------------------
CREATE TABLE spare_part (
    part_id           INT AUTO_INCREMENT PRIMARY KEY,
    plant_id          INT NOT NULL,
    name              VARCHAR(150) NOT NULL,
    description       TEXT,
    category          VARCHAR(100),
    barcode           VARCHAR(100) UNIQUE,
    unit_price        DECIMAL(12,2),
    unit_of_measure   VARCHAR(30),
    current_quantity  INT NOT NULL DEFAULT 0,   -- global default only
    reorder_threshold INT,                      -- global default only
    lead_time_days    INT,                      -- global default only
    created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_part_plant (plant_id),
    FOREIGN KEY (plant_id) REFERENCES plant(plant_id),
    CONSTRAINT chk_part_price CHECK (unit_price IS NULL OR unit_price >= 0)
) ENGINE=InnoDB;

CREATE TABLE supplier (
    supplier_id    INT AUTO_INCREMENT PRIMARY KEY,
    name           VARCHAR(150) NOT NULL,
    contact_info   VARCHAR(255),
    lead_time_days INT,
    created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE inventory (
    inventory_id  INT AUTO_INCREMENT PRIMARY KEY,
    part_id       INT NOT NULL,
    supplier_id   INT,
    location      VARCHAR(150) NOT NULL,
    current_stock INT NOT NULL DEFAULT 0,
    safety_stock  INT NOT NULL DEFAULT 0,
    reorder_point INT NOT NULL DEFAULT 0,
    last_updated  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE (part_id, location),
    CONSTRAINT chk_inv_nonneg CHECK (current_stock >= 0 AND safety_stock >= 0 AND reorder_point >= 0),
    FOREIGN KEY (part_id)     REFERENCES spare_part(part_id) ON DELETE CASCADE,
    FOREIGN KEY (supplier_id) REFERENCES supplier(supplier_id)
) ENGINE=InnoDB;

CREATE TABLE asset_spare_part (
    asset_id           INT NOT NULL,
    part_id            INT NOT NULL,
    quantity_per_asset INT NOT NULL DEFAULT 1,
    is_critical        BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (asset_id, part_id),
    CONSTRAINT chk_qty_per_asset CHECK (quantity_per_asset > 0),
    FOREIGN KEY (asset_id) REFERENCES asset(asset_id) ON DELETE CASCADE,
    FOREIGN KEY (part_id)  REFERENCES spare_part(part_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE demand_forecast (
    forecast_id        INT AUTO_INCREMENT PRIMARY KEY,
    inventory_id       INT NOT NULL,
    model_id           INT NOT NULL,
    period_start       DATE NOT NULL,
    period_end         DATE NOT NULL,
    predicted_quantity DECIMAL(12,2) NOT NULL,
    predicted_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (inventory_id, period_start, period_end, model_id),
    CONSTRAINT chk_forecast_period CHECK (period_end >= period_start),
    FOREIGN KEY (inventory_id) REFERENCES inventory(inventory_id) ON DELETE CASCADE,
    FOREIGN KEY (model_id)     REFERENCES ai_model(model_id)
) ENGINE=InnoDB;

CREATE TABLE stock_prediction (
    stock_output_id     INT AUTO_INCREMENT PRIMARY KEY,
    forecast_id         INT NOT NULL UNIQUE,
    model_id            INT NOT NULL,
    predicted_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    stockout_risk       ENUM('low','medium','high','critical') NOT NULL,
    reorder_recommended BOOLEAN NOT NULL DEFAULT FALSE,
    suggested_quantity  INT,
    lead_time_days      INT,
    reason              TEXT,
    CONSTRAINT chk_suggested_qty CHECK (suggested_quantity IS NULL OR suggested_quantity >= 0),
    FOREIGN KEY (forecast_id) REFERENCES demand_forecast(forecast_id) ON DELETE CASCADE,
    FOREIGN KEY (model_id)    REFERENCES ai_model(model_id)
) ENGINE=InnoDB;

CREATE TABLE reorder_request (
    request_id       INT AUTO_INCREMENT PRIMARY KEY,
    request_source   ENUM('AUTO_LOW_STOCK','MANUAL') NOT NULL,
    requested_by     INT,
    stock_output_id  INT,
    status           ENUM('pending','approved','ordered','received','rejected','cancelled')
                     NOT NULL DEFAULT 'pending',
    notes            TEXT,
    recommended_date DATE,
    reason           TEXT,
    created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (requested_by)    REFERENCES app_user(user_id),
    FOREIGN KEY (stock_output_id) REFERENCES stock_prediction(stock_output_id)
) ENGINE=InnoDB;

CREATE TABLE reorder_request_item (
    request_id INT NOT NULL,
    part_id    INT NOT NULL,
    quantity   INT NOT NULL,
    PRIMARY KEY (request_id, part_id),
    CONSTRAINT chk_reorder_qty CHECK (quantity > 0),
    FOREIGN KEY (request_id) REFERENCES reorder_request(request_id) ON DELETE CASCADE,
    FOREIGN KEY (part_id)    REFERENCES spare_part(part_id)
) ENGINE=InnoDB;

CREATE TABLE spare_part_usage (
    usage_id      INT AUTO_INCREMENT PRIMARY KEY,
    work_order_id INT NOT NULL,
    inventory_id  INT NOT NULL,
    recorded_by   INT,
    quantity      INT NOT NULL,
    used_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_usage_qty CHECK (quantity > 0),
    FOREIGN KEY (work_order_id) REFERENCES work_order(work_order_id) ON DELETE CASCADE,
    FOREIGN KEY (inventory_id)  REFERENCES inventory(inventory_id),
    FOREIGN KEY (recorded_by)   REFERENCES app_user(user_id)
) ENGINE=InnoDB;

CREATE TABLE stock_transaction (
    transaction_id     INT AUTO_INCREMENT PRIMARY KEY,
    inventory_id       INT NOT NULL,
    transaction_type   ENUM('RECEIPT','ISSUE','RETURN','ADJUSTMENT') NOT NULL,
    quantity_change    INT NOT NULL,
    reorder_request_id INT,
    performed_by       INT,
    reason             TEXT,
    transaction_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- RECEIPT/RETURN > 0, ISSUE < 0, ADJUSTMENT signed
    CONSTRAINT chk_stock_tx_sign CHECK (
        quantity_change <> 0 AND (
            (transaction_type IN ('RECEIPT','RETURN') AND quantity_change > 0) OR
            (transaction_type = 'ISSUE' AND quantity_change < 0) OR
            (transaction_type = 'ADJUSTMENT')
        )
    ),
    FOREIGN KEY (inventory_id)       REFERENCES inventory(inventory_id),
    FOREIGN KEY (reorder_request_id) REFERENCES reorder_request(request_id),
    FOREIGN KEY (performed_by)       REFERENCES app_user(user_id)
) ENGINE=InnoDB;

CREATE TABLE stockout_event (
    stockout_id        INT AUTO_INCREMENT PRIMARY KEY,
    inventory_id       INT NOT NULL,
    started_at         DATETIME NOT NULL,
    resolved_at        DATETIME,
    requested_quantity INT,
    unfilled_quantity  INT,
    source             VARCHAR(50),
    notes              TEXT,
    CONSTRAINT chk_stockout_dates CHECK (resolved_at IS NULL OR resolved_at >= started_at),
    FOREIGN KEY (inventory_id) REFERENCES inventory(inventory_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 8. REPORTING
-- ---------------------------------------------------------------------
CREATE TABLE report (
    report_id     INT AUTO_INCREMENT PRIMARY KEY,
    report_type   ENUM('asset_summary','work_order_summary','maintenance_kpi',
                       'inventory_summary','ai_insights') NOT NULL,
    period_start  DATE,
    period_end    DATE,
    export_format ENUM('pdf','excel','csv') NOT NULL,
    file_url      VARCHAR(500),
    generated_by  INT,
    generated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_report_period CHECK (period_end IS NULL OR period_start IS NULL OR period_end >= period_start),
    FOREIGN KEY (generated_by) REFERENCES app_user(user_id)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 9. EXTRA INDEXES
-- (InnoDB already creates an index for every FOREIGN KEY column,
--  so only composite / filtering indexes are added here.)
-- ---------------------------------------------------------------------
CREATE INDEX idx_audit_user_time      ON audit_log(user_id, created_at);
CREATE INDEX idx_notif_user_unread    ON notification(user_id, is_read, created_at);
CREATE INDEX idx_asset_status         ON asset(status);
CREATE INDEX idx_reading_sensor_time  ON sensor_reading(sensor_id, recorded_at);
CREATE INDEX idx_alert_status         ON sensor_alert(status);
CREATE INDEX idx_failpred_asset_time  ON failure_prediction(asset_id, predicted_at);
CREATE INDEX idx_rul_asset_time       ON rul_prediction(asset_id, predicted_at);
CREATE INDEX idx_risk_asset_time      ON risk_score(asset_id, calculated_at);
CREATE INDEX idx_reco_status          ON maintenance_recommendation(status);
CREATE INDEX idx_pm_due               ON preventive_maintenance_schedule(is_active, next_due_date);
CREATE INDEX idx_wo_status            ON work_order(status);
CREATE INDEX idx_health_asset_time    ON asset_health(asset_id, recorded_at);
CREATE INDEX idx_reorder_status       ON reorder_request(status);
CREATE INDEX idx_stocktx_inv_time     ON stock_transaction(inventory_id, transaction_at);
CREATE INDEX idx_stockout_inv_time    ON stockout_event(inventory_id, started_at);

-- ---------------------------------------------------------------------
-- 10. TRIGGER: keep inventory.current_stock in sync
--     (current_stock += quantity_change)
--     updated_at columns use ON UPDATE CURRENT_TIMESTAMP, no triggers needed.
-- ---------------------------------------------------------------------
CREATE TRIGGER trg_stock_transaction_apply
AFTER INSERT ON stock_transaction
FOR EACH ROW
    UPDATE inventory
       SET current_stock = current_stock + NEW.quantity_change
     WHERE inventory_id = NEW.inventory_id;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------
-- LIVE MONITORING: keys that let a device or gateway send readings to one plant
-- ---------------------------------------------------------------------
CREATE TABLE ingest_key (
    key_id       INT AUTO_INCREMENT PRIMARY KEY,
    plant_id     INT NOT NULL,
    name         VARCHAR(100) NOT NULL,
    key_prefix   VARCHAR(16) NOT NULL,           -- first characters, for display only
    key_hash     CHAR(64) NOT NULL UNIQUE,       -- SHA-256 of the key; the key itself is never stored
    active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_by   INT NULL,
    created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME NULL,
    FOREIGN KEY (plant_id)   REFERENCES plant(plant_id),
    FOREIGN KEY (created_by) REFERENCES app_user(user_id) ON DELETE SET NULL
) ENGINE=InnoDB;
