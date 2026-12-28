"""Data processing and feature engineering for Smart CMMS."""

import numpy as np
import pandas as pd
from typing import Dict, List, Optional, Tuple, Any
from pathlib import Path
import zipfile


class DataProcessor:
    """Process raw sensor data into structured format for ML models."""

    def __init__(self, equipment_type: str):
        self.equipment_type = equipment_type
        self.columns = None

    def load_nasa_cmapss(self, filepath: str) -> pd.DataFrame:
        """Load NASA C-MAPSS engine dataset.

        Dataset has 26 columns:
        1) unit number
        2) time, in cycles
        3-5) operational setting 1-3
        6-26) sensor measurements 1-21

        Uses pandas read_csv with sep='\\s+' to handle variable whitespace.
        """
        columns = [
            'unit_number', 'time_cycles',
            'op_setting_1', 'op_setting_2', 'op_setting_3'
        ] + [f'sensor_{i}' for i in range(1, 22)]  # 21 sensors

        df = pd.read_csv(filepath, sep=r'\s+', header=None, names=columns, engine='python')
        # Some lines may have trailing whitespace creating extra NaN column; truncate to 26
        df = df.iloc[:, :26]

        return df

    def load_pump_data(self, filepath: str) -> pd.DataFrame:
        """Load pump maintenance dataset."""
        return pd.read_csv(filepath)

    def load_compressor_data(self, filepath: str) -> pd.DataFrame:
        """Load compressor dataset from zip file."""
        with zipfile.ZipFile(filepath, 'r') as z:
            # Find the CSV file in the archive
            csv_name = [n for n in z.namelist() if n.endswith('.csv')][0]
            with z.open(csv_name) as f:
                return pd.read_csv(f)

    def load(self, filepath: str) -> pd.DataFrame:
        """Load dataset based on equipment type."""
        if self.equipment_type == 'engine':
            return self.load_nasa_cmapss(filepath)
        elif self.equipment_type == 'pump':
            return self.load_pump_data(filepath)
        elif self.equipment_type == 'compressor':
            return self.load_compressor_data(str(filepath))
        else:
            raise ValueError(f"Unknown equipment type: {self.equipment_type}")


class FeatureEngineer:
    """Feature engineering for predictive maintenance models."""

    def __init__(self, sequence_length: int = 30, stride: int = 1):
        self.sequence_length = sequence_length
        self.stride = stride

    def create_sequences(
        self,
        data: pd.DataFrame,
        target_column: Optional[str] = None
    ) -> Tuple[np.ndarray, Optional[np.ndarray]]:
        """Create sliding window sequences for time-series models."""
        numeric_cols = data.select_dtypes(include=[np.number]).columns.tolist()

        if target_column and target_column in numeric_cols:
            numeric_cols.remove(target_column)
            targets = data[target_column].values
        else:
            targets = None

        features = data[numeric_cols].values

        sequences = []
        labels = []

        for i in range(0, len(features) - self.sequence_length + 1, self.stride):
            seq = features[i:i + self.sequence_length]
            sequences.append(seq)

            if targets is not None:
                labels.append(targets[i + self.sequence_length - 1])

        X = np.array(sequences)
        y = np.array(labels) if labels else None

        return X, y

    def engineer_features(self, data: pd.DataFrame) -> pd.DataFrame:
        """Engineer additional features from raw sensor data."""
        df = data.copy()

        numeric_cols = df.select_dtypes(include=[np.number]).columns.tolist()

        for col in numeric_cols:
            if col in ['unit_number', 'time_cycles']:
                continue

            # Rolling statistics
            df[f'{col}_rolling_mean'] = df[col].rolling(window=30, min_periods=1).mean()
            df[f'{col}_rolling_std'] = df[col].rolling(window=30, min_periods=1).std()
            df[f'{col}_diff'] = df[col].diff()
            df[f'{col}_abs_diff'] = df[col].diff().abs()

            # Min-max normalization (per column)
            col_min = df[col].min()
            col_max = df[col].max()
            if col_max > col_min:
                df[f'{col}_norm'] = (df[col] - col_min) / (col_max - col_min)
            else:
                df[f'{col}_norm'] = 0.0

        return df

    def compute_health_features(self, data: pd.DataFrame) -> pd.DataFrame:
        """Compute health indicators from sensor data."""
        df = data.copy()

        # Pressure-related health indicators
        if 'Inlet_Pressure' in df.columns and 'Outlet_Pressure' in df.columns:
            df['pressure_drop'] = df['Inlet_Pressure'] - df['Outlet_Pressure']
            df['pressure_ratio'] = df['Outlet_Pressure'] / (df['Inlet_Pressure'] + 1e-6)

        # Temperature-related indicators
        temp_cols = [c for c in df.columns if 'Temperature' in c]
        if temp_cols:
            df['temp_variation'] = df[temp_cols].std(axis=1)

        # Vibration indicators
        vib_cols = [c for c in df.columns if 'Vibration' in c]
        if vib_cols:
            df['vibration_magnitude'] = np.sqrt(
                (df[[c for c in vib_cols if '_X' in str(c)]].pow(2).sum(axis=1) +
                 df[[c for c in vib_cols if '_Y' in str(c)]].pow(2).sum(axis=1) +
                 df[[c for c in vib_cols if '_Z' in str(c)]].pow(2).sum(axis=1))
            ).pow(0.5)

        # Power-related indicators
        if 'Active_Power' in df.columns and 'Reactive_Power' in df.columns:
            df['power_factor_calc'] = df['Active_Power'] / (
                df['Active_Power']**2 + df['Reactive_Power']**2
            ).pow(0.5)

        return df


class LabelExtractor:
    """Extract failure labels from datasets."""

    @staticmethod
    def extract_from_failure_codes(data: pd.DataFrame) -> np.ndarray:
        """Extract labels from failure_code column (pump dataset)."""
        if 'Failure_Code' in data.columns:
            return data['Failure_Code'].values
        return np.zeros(len(data))

    @staticmethod
    def generate_from_rul(rul_values: np.ndarray) -> np.ndarray:
        """Generate failure labels from RUL values."""
        # Convert RUL to failure stage
        labels = np.zeros_like(rul_values, dtype=int)

        # Define thresholds
        critical_threshold = 100
        severe_threshold = 500
        moderate_threshold = 1000
        early_threshold = 5000

        conditions = [
            rul_values <= critical_threshold,
            rul_values <= severe_threshold,
            rul_values <= moderate_threshold,
            rul_values <= early_threshold
        ]
        choices = [4, 3, 2, 1]

        labels = np.select(conditions, choices, default=0)
        return labels

    @staticmethod
    def create_rul_labels(data: pd.DataFrame) -> np.ndarray:
        """Create RUL labels for NASA C-MAPSS data."""
        rul = np.zeros(len(data))

        for unit in data['unit_number'].unique():
            unit_mask = data['unit_number'] == unit
            unit_indices = np.where(unit_mask)[0]

            if len(unit_indices) > 0:
                # Last cycle for each unit in training data has max RUL
                # For test data, RUL is provided separately
                rul[unit_indices] = len(unit_indices) - np.arange(len(unit_indices))

        return rul


def load_all_datasets(data_dir: str) -> Dict[str, pd.DataFrame]:
    """Load all available datasets."""
    data_dir = Path(data_dir)
    datasets = {}

    # Load NASA C-MAPSS
    cmapss_dir = data_dir / 'NASA_CMAPSS'
    if cmapss_dir.exists():
        processor = DataProcessor('engine')
        for fd in ['train_FD001.txt', 'train_FD002.txt', 'train_FD003.txt', 'train_FD004.txt']:
            filepath = cmapss_dir / fd
            if filepath.exists():
                datasets[fd.replace('.txt', '')] = processor.load_nasa_cmapss(str(filepath))

    # Load Pump data
    pump_file = data_dir / 'pump' / 'MBG12_1sec_data.csv'
    if pump_file.exists():
        processor = DataProcessor('pump')
        datasets['pump'] = processor.load_pump_data(str(pump_file))

    # Load Compressor data
    compressor_file = data_dir / 'compressor' / 'metropt+3+dataset.zip'
    if compressor_file.exists():
        processor = DataProcessor('compressor')
        datasets['compressor'] = processor.load_compressor_data(str(compressor_file))

    return datasets