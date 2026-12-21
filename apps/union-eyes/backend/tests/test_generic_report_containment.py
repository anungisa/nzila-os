"""Execute generic-report refusal boundaries without services or dependencies.

Run with Python's stdlib runner from backend:
    python3 -m unittest discover -s tests -p test_generic_report_containment.py -v

These tests load the complete production modules and call their real methods.
Import-only Django/DRF/Celery stand-ins permit this bounded check where those
packages are absent. They do not qualify DRF authentication, URL dispatch,
Celery result states, a deployed worker or a broker. Side-effect boundaries
are trapped explicitly; unrelated enqueue/retry behavior is also exercised.
"""

import builtins
import importlib.util
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch


BACKEND = Path(__file__).resolve().parents[1]


def _module(name, **attributes):
    module = ModuleType(name)
    module.__dict__.update(attributes)
    return module


class _Response:
    def __init__(self, data, status=200):
        self.data = data
        self.status_code = status


class _IsAuthenticated:
    pass


def _framework_imports():
    status = SimpleNamespace(**{
        "HTTP_%s_%s" % (code, name): code
        for code, name in (
            (200, "OK"), (202, "ACCEPTED"), (400, "BAD_REQUEST"),
            (403, "FORBIDDEN"), (404, "NOT_FOUND"),
            (500, "INTERNAL_SERVER_ERROR"), (501, "NOT_IMPLEMENTED"),
        )
    })
    identity = lambda function: function
    decorator = lambda *args, **kwargs: identity

    def shared_task(**options):
        def decorate(function):
            function.task_options = options
            return function
        return decorate

    return {
        "django": _module("django"),
        "django.conf": _module("django.conf", settings=SimpleNamespace()),
        "django.http": _module("django.http", JsonResponse=_Response),
        "django.views": _module("django.views", View=type("View", (), {})),
        "django.views.decorators": _module("django.views.decorators"),
        "django.views.decorators.csrf": _module(
            "django.views.decorators.csrf", csrf_exempt=identity,
        ),
        "django.utils": _module("django.utils", timezone=SimpleNamespace()),
        "django.utils.decorators": _module(
            "django.utils.decorators", method_decorator=decorator,
        ),
        "rest_framework": _module("rest_framework", status=status),
        "rest_framework.decorators": _module(
            "rest_framework.decorators", api_view=decorator,
            permission_classes=decorator,
        ),
        "rest_framework.permissions": _module(
            "rest_framework.permissions", IsAuthenticated=_IsAuthenticated,
        ),
        "rest_framework.response": _module(
            "rest_framework.response", Response=_Response,
        ),
        "rest_framework.views": _module(
            "rest_framework.views", APIView=type("APIView", (), {}),
        ),
        "celery": _module("celery", shared_task=shared_task),
    }


def _load_source(name, relative_path):
    spec = importlib.util.spec_from_file_location(name, BACKEND / relative_path)
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, _framework_imports()):
        spec.loader.exec_module(module)
    return module


def _deny_imports(*prefixes):
    real_import = builtins.__import__

    def checked_import(name, *args, **kwargs):
        if any(name == prefix or name.startswith(prefix + ".") for prefix in prefixes):
            raise AssertionError("Forbidden side-effect import: " + name)
        return real_import(name, *args, **kwargs)

    return patch("builtins.__import__", side_effect=checked_import)


class GenericReportEnqueueContainmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.views = _load_source(
            "generic_report_enqueue_boundary", "services/api/task_enqueue_views.py",
        )

    def request(self, data, role=None):
        return SimpleNamespace(data=data, org_role=role, user_id="caller")

    def assert_unavailable(self, response):
        self.assertEqual(response.status_code, 501)
        self.assertEqual(response.data["code"], "REPORT_GENERATION_NOT_IMPLEMENTED")
        self.assertNotIn("task_id", response.data)
        self.assertNotIn("path", response.data)
        self.assertNotIn("success", response.data)

    def test_report_is_refused_for_every_role_before_broker_or_task_import(self):
        for role in (None, "member", "admin", "org:admin", "platform_admin"):
            with self.subTest(role=role), patch.object(
                self.views, "_get_celery_app", side_effect=AssertionError("broker"),
            ) as broker, _deny_imports("config.celery", "analytics.tasks", "celery"):
                response = self.views.TaskEnqueueView().post(self.request({
                    "job_type": "generate-report",
                    "kwargs": {
                        "report_type": "members", "org_id": "another-org",
                        "user_id": "another-user", "role": "admin",
                    },
                    "options": {"queue": "email"},
                }, role))
                self.assert_unavailable(response)
                broker.assert_not_called()

    def test_report_refusal_precedes_parsing_malformed_arguments(self):
        with patch.object(self.views, "_get_celery_app") as broker:
            response = self.views.TaskEnqueueView().post(self.request({
                "job_type": "generate-report", "kwargs": object(), "options": None,
            }))
        self.assert_unavailable(response)
        broker.assert_not_called()

    def test_unrelated_enqueue_preserves_task_arguments_and_safe_options(self):
        app = Mock()
        app.signature.return_value.apply_async.return_value.id = "email-task"
        arguments = {"to": "recipient@example.invalid", "subject": "Example"}
        with patch.object(self.views, "_get_celery_app", return_value=app):
            response = self.views.TaskEnqueueView().post(self.request({
                "job_type": "send-email", "kwargs": arguments,
                "options": {"countdown": 4, "queue": "email", "unrecognized": True},
            }))
        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.data["task_id"], "email-task")
        app.signature.assert_called_once_with(
            "notifications.tasks.send_email_task", kwargs=arguments,
            countdown=4, queue="email",
        )
        app.signature.return_value.apply_async.assert_called_once_with()

    def test_unrelated_admin_boundary_and_unknown_job_still_refuse(self):
        with patch.object(self.views, "_get_celery_app") as broker:
            cleanup = self.views.TaskEnqueueView().post(self.request({"job_type": "cleanup"}))
            unknown = self.views.TaskEnqueueView().post(self.request({"job_type": "unknown"}))
            missing = self.views.TaskEnqueueView().post(self.request({}))
        self.assertEqual((cleanup.status_code, unknown.status_code, missing.status_code), (403, 400, 400))
        broker.assert_not_called()

    def test_authentication_permission_declaration_is_preserved(self):
        self.assertEqual(self.views.TaskEnqueueView.permission_classes, [_IsAuthenticated])
        self.assertEqual(self.views.RetryTaskView.permission_classes, [_IsAuthenticated])

    def _task_result_imports(self, record):
        manager = Mock()
        manager.filter.return_value.first.return_value = record
        return {
            "django_celery_results": _module("django_celery_results"),
            "django_celery_results.models": _module(
                "django_celery_results.models", TaskResult=SimpleNamespace(objects=manager),
            ),
        }, manager

    def test_historical_report_retry_is_refused_before_kwargs_or_broker(self):
        class HistoricalReport:
            status = "FAILURE"
            task_name = "analytics.tasks.generate_report_task"

            @property
            def kwargs(self):
                raise AssertionError("Historical report arguments must not be read")

        imports, manager = self._task_result_imports(HistoricalReport())
        with patch.dict(sys.modules, imports), patch.object(
            self.views, "_get_celery_app", side_effect=AssertionError("broker"),
        ) as broker, _deny_imports("config.celery", "analytics.tasks", "celery"):
            response = self.views.RetryTaskView().post(self.request({}, "admin"), "old-report")
        self.assert_unavailable(response)
        manager.filter.assert_called_once_with(task_id="old-report")
        broker.assert_not_called()

    def test_unrelated_retry_still_dispatches_with_recovered_arguments(self):
        imports, _ = self._task_result_imports(SimpleNamespace(
            status="FAILURE", task_name="notifications.tasks.send_email_task",
            kwargs="{'to': 'recipient@example.invalid'}",
        ))
        app = Mock()
        app.send_task.return_value.id = "new-email"
        with patch.dict(sys.modules, imports), patch.object(
            self.views, "_get_celery_app", return_value=app,
        ):
            response = self.views.RetryTaskView().post(self.request({}, "org:admin"), "old-email")
        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.data["new_task_id"], "new-email")
        app.send_task.assert_called_once_with(
            "notifications.tasks.send_email_task", kwargs={"to": "recipient@example.invalid"},
        )

    def test_retry_still_requires_admin_before_result_data_access(self):
        with _deny_imports("django_celery_results"), patch.object(
            self.views, "_get_celery_app",
        ) as broker:
            response = self.views.RetryTaskView().post(self.request({}), "old-report")
        self.assertEqual(response.status_code, 403)
        broker.assert_not_called()


class GenericReportTaskContainmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tasks = _load_source("generic_report_worker_boundary", "analytics/tasks.py")

    def test_stale_and_direct_tasks_fail_before_dispatch_files_models_or_email(self):
        for report_type in ("claims", "members", "grievances", "usage", "gdpr-export", "unknown"):
            for notify_user in (True, False):
                bound_task = SimpleNamespace(retry=Mock(side_effect=AssertionError("retry")))
                with self.subTest(report_type=report_type, notify_user=notify_user), patch.object(
                    self.tasks.os, "makedirs", side_effect=AssertionError("filesystem"),
                ) as mkdir, patch("builtins.open", side_effect=AssertionError("file")) as file_open, patch.object(
                    self.tasks, "_dispatch_report", side_effect=AssertionError("report/model I/O"),
                ) as dispatch, patch.object(
                    self.tasks, "_notify_report_ready", side_effect=AssertionError("email"),
                ) as notify, _deny_imports("grievances", "unions", "auth_core", "notifications"):
                    with self.assertRaises(self.tasks.ReportGenerationNotImplemented) as refusal:
                        self.tasks.generate_report_task(
                            bound_task, report_type=report_type, org_id="other-org",
                            user_id="other-user", parameters={"format": "csv"},
                            notify_user=notify_user,
                        )
                    self.assertEqual(str(refusal.exception), "Governed report generation is not implemented.")
                    for boundary in (mkdir, file_open, dispatch, notify, bound_task.retry):
                        boundary.assert_not_called()

    def test_refusal_does_not_inspect_caller_parameters(self):
        class UntrustedParameters:
            def __bool__(self):
                raise AssertionError("Task parameters must not be evaluated")

        with self.assertRaises(self.tasks.ReportGenerationNotImplemented):
            self.tasks.generate_report_task(
                SimpleNamespace(), report_type="members", org_id="org", user_id="user",
                parameters=UntrustedParameters(),
            )

    def test_registered_task_name_is_preserved_with_no_retry_allowance(self):
        options = self.tasks.generate_report_task.task_options
        self.assertEqual(options["name"], "analytics.tasks.generate_report_task")
        self.assertEqual(options["queue"], "reports")
        self.assertEqual(options["max_retries"], 0)
        self.assertNotIn("autoretry_for", options)


if __name__ == "__main__":
    unittest.main()
