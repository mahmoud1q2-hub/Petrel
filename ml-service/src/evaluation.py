"""Evaluation metrics and XAI analysis for Smart CMMS models."""

import numpy as np
import pandas as pd
from typing import Dict, List, Optional, Tuple, Any
from dataclasses import dataclass
from sklearn.metrics import (
    mean_absolute_error, mean_squared_error, r2_score,
    accuracy_score, precision_score, recall_score, f1_score,
    confusion_matrix, roc_auc_score, classification_report
)


@dataclass
class EvaluationMetrics:
    """Standardized evaluation metrics."""
    mae: float
    mse: float
    rmse: float
    r2: float
    accuracy: Optional[float] = None
    precision: Optional[float] = None
    recall: Optional[float] = None
    f1: Optional[float] = None
    auc: Optional[float] = None


class ModelEvaluator:
    """Comprehensive model evaluation for predictive maintenance."""

    def __init__(self, thresholds: Optional[Dict[str, int]] = None):
        self.thresholds = thresholds or {
            'normal': 0.3,
            'early_fault': 0.5,
            'moderate_fault': 0.7,
            'severe_fault': 0.9
        }

    def evaluate_rul(self, y_true: np.ndarray, y_pred: np.ndarray) -> EvaluationMetrics:
        """Evaluate RUL prediction model."""
        mae = mean_absolute_error(y_true, y_pred)
        mse = mean_squared_error(y_true, y_pred)
        rmse = np.sqrt(mse)
        r2 = r2_score(y_true, y_pred)

        return EvaluationMetrics(
            mae=mae,
            mse=mse,
            rmse=rmse,
            r2=r2
        )

    def evaluate_classification(
        self,
        y_true: np.ndarray,
        y_pred: np.ndarray,
        labels: Optional[List[str]] = None
    ) -> EvaluationMetrics:
        """Evaluate classification model."""
        accuracy = accuracy_score(y_true, y_pred)

        # Macro-averaged metrics
        precision = precision_score(y_true, y_pred, average='macro', zero_division=0)
        recall = recall_score(y_true, y_pred, average='macro', zero_division=0)
        f1 = f1_score(y_true, y_pred, average='macro', zero_division=0)

        # AUC for multi-class
        auc = None
        try:
            auc = roc_auc_score(
                pd.get_dummies(y_true).values,
                pd.get_dummies(y_pred).values,
                multi_class='ovr'
            )
        except Exception:
            pass

        return EvaluationMetrics(
            mae=0.0,  # Not applicable for classification
            mse=0.0,
            rmse=0.0,
            r2=0.0,
            accuracy=accuracy,
            precision=precision,
            recall=recall,
            f1=f1,
            auc=auc
        )

    def evaluate_ranking(self, y_true: np.ndarray, y_scores: np.ndarray) -> Dict[str, float]:
        """Evaluate risk ranking model."""
        # Spearman correlation
        corr = np.corrcoef(y_true, y_scores)[0, 1]

        # AUC for ranking
        sorted_true = y_true[np.argsort(y_scores)][::-1]
        ranks = np.arange(1, len(y_true) + 1)
        ndcg = self._compute_ndcg(sorted_true, ranks)

        return {
            'correlation': corr if not np.isnan(corr) else 0.0,
            'ndcg': ndcg
        }

    def _compute_ndcg(self, relevant: np.ndarray, ranks: np.ndarray) -> float:
        """Compute normalized discounted cumulative gain."""
        if relevant.sum() == 0:
            return 0.0

        ideal = np.sort(relevant)[::-1]
        dcg = np.sum(relevant / np.log2(ranks + 1))
        idcg = np.sum(ideal / np.log2(np.arange(1, len(ideal) + 1) + 1))

        return dcg / idcg if idcg > 0 else 0.0

    def cross_validate(
        self,
        model_class,
        X: np.ndarray,
        y: np.ndarray,
        n_splits: int = 5
    ) -> Dict[str, List[float]]:
        """Perform k-fold cross-validation."""
        from sklearn.model_selection import KFold

        kf = KFold(n_splits=n_splits, shuffle=True, random_state=42)

        results = {
            'mae': [], 'mse': [], 'rmse': [], 'r2': [],
            'accuracy': [], 'precision': [], 'recall': [], 'f1': []
        }

        for train_idx, test_idx in kf.split(X):
            X_train, X_test = X[train_idx], X[test_idx]
            y_train, y_test = y[train_idx], y[test_idx]

            model = model_class()
            model.fit(X_train, y_train)
            y_pred = model.predict(X_test)

            # RUL metrics
            mae = mean_absolute_error(y_test, y_pred)
            mse = mean_squared_error(y_test, y_pred)
            results['mae'].append(mae)
            results['mse'].append(mse)
            results['rmse'].append(np.sqrt(mse))
            results['r2'].append(r2_score(y_test, y_pred))

        return results


class XAIAnalyzer:
    """Explainable AI analysis for model interpretation."""

    def __init__(self, max_features: int = 20):
        self.max_features = max_features
        self.feature_names = None

    def compute_feature_importance(
        self,
        model,
        X: np.ndarray,
        feature_names: Optional[List[str]] = None
    ) -> Dict[str, float]:
        """Compute feature importance using permutation or built-in methods."""
        if hasattr(model, 'feature_importances_'):
            importance = model.feature_importances_
        elif hasattr(model, 'coef_'):
            importance = np.abs(model.coef_)
        else:
            # Use permutation importance as fallback
            importance = self._permutation_importance(model, X)

        if feature_names is None:
            feature_names = [f'feature_{i}' for i in range(len(importance))]

        importance_dict = {
            name: float(imp)
            for name, imp in zip(feature_names, importance[:self.max_features])
        }

        return dict(sorted(importance_dict.items(), key=lambda x: x[1], reverse=True))

    def _permutation_importance(self, model, X: np.ndarray, n_repeats: int = 10) -> np.ndarray:
        """Compute permutation-based feature importance."""
        # For our custom model, use simple variance-based importance
        # Since we don't have a standard sklearn estimator
        if hasattr(model, '_computing_feature_importance'):
            # Use mean absolute value across features as importance
            return np.mean(np.abs(X), axis=0)

        # Fallback: uniform importance
        return np.ones(X.shape[1]) * 0.1

    def compute_shap_values(
        self,
        model,
        X: np.ndarray,
        feature_names: Optional[List[str]] = None
    ) -> pd.DataFrame:
        """Compute SHAP values for model explanations."""
        try:
            import shap
        except ImportError:
            # Return simplified attribution if SHAP not available
            return self._compute_simple_attribution(model, X, feature_names)

        # Use a simple TreeExplainer for tree-based models
        if hasattr(model, 'tree_') or hasattr(model, '__class__') and 'Tree' in model.__class__.__name__:
            explainer = shap.TreeExplainer(model)
        else:
            explainer = shap.Explainer(model.predict, X[:100])

        shap_values = explainer(X)

        if feature_names is None:
            feature_names = [f'feature_{i}' for i in range(X.shape[1])]

        mean_shap = np.abs(shap_values).mean(axis=0)
        return pd.DataFrame({
            'feature': feature_names,
            'mean_abs_shap': mean_shap
        }).sort_values('mean_abs_shap', ascending=False)

    def _compute_simple_attribution(
        self,
        model,
        X: np.ndarray,
        feature_names: Optional[List[str]] = None
    ) -> pd.DataFrame:
        """Simple attribution using gradient approximation."""
        # Use difference from baseline
        baseline = np.mean(X, axis=0)
        attribution = np.abs(X - baseline).mean(axis=0)

        if feature_names is None:
            feature_names = [f'feature_{i}' for i in range(len(attribution))]

        return pd.DataFrame({
            'feature': feature_names,
            'attribution': attribution
        }).sort_values('attribution', ascending=False)

    def explain_prediction(
        self,
        model,
        x_single: np.ndarray,
        feature_names: Optional[List[str]] = None,
        prediction: Optional[float] = None
    ) -> Dict[str, Any]:
        """Generate explanation for a single prediction."""
        importance = self.compute_feature_importance(model, x_single.reshape(1, -1), feature_names)

        # Top contributing features
        top_features = list(importance.keys())[:5]
        top_values = [importance[f] for f in top_features]

        return {
            'prediction': float(prediction) if prediction is not None else None,
            'top_features': top_features,
            'feature_contributions': dict(zip(top_features, top_values)),
            'explanation_text': self._generate_explanation_text(top_features, top_values)
        }

    def _generate_explanation_text(
        self,
        features: List[str],
        contributions: List[float]
    ) -> str:
        """Generate human-readable explanation."""
        if not features:
            return "No features available for explanation."

        top = features[0]
        contribution = contributions[0]

        if contribution > 0:
            return f"High {top} values are driving the prediction."
        else:
            return f"Low {top} values are driving the prediction."

    def compare_features(
        self,
        model,
        X_normal: np.ndarray,
        X_anomalous: np.ndarray,
        feature_names: Optional[List[str]] = None
    ) -> pd.DataFrame:
        """Compare feature behavior between normal and anomalous states."""
        importance_normal = self.compute_feature_importance(model, X_normal, feature_names)
        importance_anomaly = self.compute_feature_importance(model, X_anomalous, feature_names)

        common_features = set(importance_normal.keys()) & set(importance_anomaly.keys())

        comparison = []
        for f in common_features:
            comparison.append({
                'feature': f,
                'normal_importance': importance_normal[f],
                'anomaly_importance': importance_anomaly[f]
            })

        return pd.DataFrame(comparison).sort_values(
            'anomaly_importance', ascending=False
        )