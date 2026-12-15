// Fixed PHP snippets run with `php -r <snippet> -- <args>` in the Laravel app's
// directory. User input only arrives as $argv[1..], never as part of the code.

/** Marker the snippets print before their result, so boot noise can be skipped. */
export const RESULT_MARKER = "__DDEV_MCP_RESULT__";
/** Marker before an error message; only valid before the result marker. */
export const ERROR_MARKER = "__DDEV_MCP_ERROR__";

/** Boot the Laravel app like artisan does. */
const BOOTSTRAP = String.raw`
require getcwd() . "/vendor/autoload.php";
$app = require getcwd() . "/bootstrap/app.php";
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
`;

const JSON_FLAGS = "JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE";

/** $argv[1]: config key in dot notation, or empty for the top-level keys. */
export const CONFIG_SCRIPT = String.raw`
${BOOTSTRAP}
$key = $argv[1] ?? "";
if ($key === "") {
    $value = array_keys(config()->all());
} elseif (!config()->has($key)) {
    echo "\n${ERROR_MARKER}\nConfig key '" . $key . "' does not exist";
    exit(0);
} else {
    $value = config($key);
}
$plain = function (&$item) {
    if ($item instanceof Closure) $item = "(closure)";
    elseif (is_object($item)) $item = "(object " . get_class($item) . ")";
};
if (is_array($value)) array_walk_recursive($value, $plain);
else $plain($value);
echo "\n${RESULT_MARKER}\n" . json_encode($value, ${JSON_FLAGS});
`;

/**
 * $argv[1]: PHP code. Runs it in PsySH like `artisan tinker`, with Tinker's
 * class aliases, and prints the value of the last expression.
 */
export const TINKER_SCRIPT = String.raw`
${BOOTSTRAP}
if (!class_exists(Psy\Shell::class)) {
    echo "\n${ERROR_MARKER}\nPsySH is not installed; add it with: composer require laravel/tinker";
    exit(0);
}
$shell = new Psy\Shell(new Psy\Configuration(["usePcntl" => false, "updateCheck" => "never", "useReadline" => false]));
$shell->setOutput(new Symfony\Component\Console\Output\ConsoleOutput());
$classMap = base_path("vendor/composer/autoload_classmap.php");
if (class_exists(Laravel\Tinker\ClassAliasAutoloader::class) && file_exists($classMap)) {
    Laravel\Tinker\ClassAliasAutoloader::register($shell, $classMap, config("tinker.alias", []), config("tinker.dont_alias", []));
}
try {
    $result = $shell->execute($argv[1], true);
} catch (Throwable $e) {
    echo "\n${ERROR_MARKER}\n" . get_class($e) . ": " . $e->getMessage();
    exit(0);
}
echo "\n${RESULT_MARKER}\n";
if (is_object($result)) {
    $json = json_encode($result, JSON_PRETTY_PRINT | ${JSON_FLAGS});
    echo get_class($result) . " " . ($json === false ? print_r($result, true) : $json);
} elseif (is_array($result)) {
    $json = json_encode($result, JSON_PRETTY_PRINT | ${JSON_FLAGS});
    echo $json === false ? print_r($result, true) : $json;
} else {
    echo var_export($result, true);
}
`;

/** $argv[1]: entry type or empty; $argv[2]: limit. Newest Telescope entries. */
export const TELESCOPE_SCRIPT = String.raw`
${BOOTSTRAP}
$type = $argv[1] ?? "";
$limit = max(1, min(100, (int) ($argv[2] ?? 20)));
$query = Illuminate\Support\Facades\DB::connection(config("telescope.storage.database.connection"))
    ->table("telescope_entries")->orderByDesc("sequence")->limit($limit);
if ($type !== "") $query->where("type", $type);
$max = 4000;
$rows = $query->get(["uuid", "type", "created_at", "content"])->map(function ($row) use ($max) {
    // Cut large entries here, so 100 of them cannot exceed the output buffer.
    $row->content = strlen($row->content) > $max
        ? ["truncated" => true, "preview" => mb_strcut($row->content, 0, $max)]
        : json_decode($row->content, true);
    return $row;
});
echo "\n${RESULT_MARKER}\n" . json_encode($rows, ${JSON_FLAGS});
`;
