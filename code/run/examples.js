export const EXAMPLES = [
 {
  "lang": "c",
  "title": "你好，C 语言",
  "desc": "从第一个 printf 开始",
  "code": "#include <stdio.h>\n\nint main(void) {\n    printf(\"Hello, C!\\n\");\n    printf(\"你好，世界！\\n\");\n    return 0;\n}\n"
 },
 {
  "lang": "c",
  "title": "读取两个整数",
  "desc": "使用 scanf 读取标准输入",
  "code": "#include <stdio.h>\n\nint main(void) {\n    int a, b;\n\n    printf(\"请输入两个整数：\");\n    if (scanf(\"%d %d\", &a, &b) != 2) {\n        printf(\"输入格式不正确\\n\");\n        return 1;\n    }\n\n    printf(\"%d + %d = %d\\n\", a, b, a + b);\n    return 0;\n}\n"
 },
 {
  "lang": "c",
  "title": "冒泡排序",
  "desc": "数组、循环与函数",
  "code": "#include <stdio.h>\n\nvoid bubble_sort(int arr[], int n) {\n    for (int i = 0; i < n - 1; i++) {\n        for (int j = 0; j < n - 1 - i; j++) {\n            if (arr[j] > arr[j + 1]) {\n                int temp = arr[j];\n                arr[j] = arr[j + 1];\n                arr[j + 1] = temp;\n            }\n        }\n    }\n}\n\nint main(void) {\n    int n;\n    if (scanf(\"%d\", &n) != 1 || n <= 0 || n > 100) {\n        return 1;\n    }\n\n    int numbers[100];\n    for (int i = 0; i < n; i++) {\n        scanf(\"%d\", &numbers[i]);\n    }\n\n    bubble_sort(numbers, n);\n    for (int i = 0; i < n; i++) {\n        printf(\"%d%s\", numbers[i], i == n - 1 ? \"\\n\" : \" \");\n    }\n    return 0;\n}\n"
 },
 {
  "lang": "c",
  "title": "指针与交换",
  "desc": "通过指针修改变量的值",
  "code": "#include <stdio.h>\n\nvoid swap(int *left, int *right) {\n    int temp = *left;\n    *left = *right;\n    *right = temp;\n}\n\nint main(void) {\n    int a = 10;\n    int b = 25;\n\n    printf(\"交换前：a = %d, b = %d\\n\", a, b);\n    swap(&a, &b);\n    printf(\"交换后：a = %d, b = %d\\n\", a, b);\n    return 0;\n}\n"
 },
 {
  "lang": "c",
  "title": "结构体与平均分",
  "desc": "组织数据并计算平均分",
  "code": "#include <stdio.h>\n\ntypedef struct {\n    const char *name;\n    int math;\n    int english;\n} Student;\n\nint main(void) {\n    Student students[] = {\n        {\"小林\", 92, 88},\n        {\"小周\", 85, 94},\n        {\"小陈\", 90, 91}\n    };\n    int count = sizeof(students) / sizeof(students[0]);\n\n    for (int i = 0; i < count; i++) {\n        double average = (students[i].math + students[i].english) / 2.0;\n        printf(\"%s：%.1f 分\\n\", students[i].name, average);\n    }\n    return 0;\n}\n"
 },
 {
  "lang": "c",
  "title": "找错：数组越界",
  "desc": "运行一下，看它指出是哪一行",
  "code": "#include <stdio.h>\n\nint main(void) {\n    int score[5] = {90, 85, 77, 92, 68};\n    int sum = 0;\n\n    for (int i = 0; i <= 5; i++) {   // 5 个数，下标只到 4\n        sum += score[i];\n    }\n    printf(\"总分：%d\\n\", sum);\n    return 0;\n}\n"
 },
 {
  "lang": "c",
  "title": "写文件再读回来",
  "desc": "fopen、fprintf、fgets，二级 C 常考",
  "code": "#include <stdio.h>\n\nint main(void) {\n    FILE *fp = fopen(\"成绩.txt\", \"w\");\n    if (fp == NULL) return 1;\n    fprintf(fp, \"小李 92\\n小王 87\\n\");\n    fclose(fp);\n\n    char line[64];\n    fp = fopen(\"成绩.txt\", \"r\");\n    while (fgets(line, sizeof line, fp) != NULL) {\n        printf(\"读到：%s\", line);\n    }\n    fclose(fp);\n    return 0;\n}\n"
 },
 {
  "lang": "cpp",
  "title": "你好，C++",
  "desc": "cin 和 cout",
  "code": "#include <iostream>\n#include <string>\nusing namespace std;\n\nint main() {\n    string name;\n    cout << \"你叫什么名字？\";\n    cin >> name;\n    cout << \"你好，\" << name << \"！\" << endl;\n    return 0;\n}\n"
 },
 {
  "lang": "cpp",
  "title": "统计每个词出现几次",
  "desc": "map、范围 for、结构化绑定",
  "code": "#include <iostream>\n#include <map>\n#include <sstream>\n#include <string>\nusing namespace std;\n\nint main() {\n    stringstream text(\"to be or not to be\");\n    map<string, int> count;\n    string word;\n    while (text >> word) count[word]++;\n\n    for (const auto &[w, n] : count) {\n        cout << w << \" 出现 \" << n << \" 次\\n\";\n    }\n}\n"
 },
 {
  "lang": "cpp",
  "title": "最短路 Dijkstra",
  "desc": "优先队列，竞赛常用写法",
  "code": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    int n = 5;\n    vector<vector<pair<int, int>>> g(n);\n    auto add = [&](int a, int b, int w) { g[a].push_back({b, w}); g[b].push_back({a, w}); };\n    add(0, 1, 4); add(0, 2, 1); add(2, 1, 2); add(1, 3, 5); add(2, 3, 8); add(3, 4, 3);\n\n    vector<int> dist(n, INT_MAX);\n    priority_queue<pair<int, int>, vector<pair<int, int>>, greater<>> q;\n    q.push({dist[0] = 0, 0});\n    while (!q.empty()) {\n        auto [d, u] = q.top(); q.pop();\n        if (d > dist[u]) continue;\n        for (auto [v, w] : g[u])\n            if (d + w < dist[v]) q.push({dist[v] = d + w, v});\n    }\n    for (int i = 0; i < n; i++) cout << \"0 到 \" << i << \"：\" << dist[i] << \"\\n\";\n}\n"
 },
 {
  "lang": "python",
  "title": "你好，Python",
  "desc": "input 和 f-string",
  "code": "name = input(\"你叫什么名字？\")\nage = int(input(\"今年几岁？\"))\nprint(f\"你好，{name}！明年你就 {age + 1} 岁了。\")\n"
 },
 {
  "lang": "python",
  "title": "猜数字",
  "desc": "循环、判断、随机数",
  "code": "import random\n\nanswer = random.randint(1, 100)\nfor i in range(1, 8):\n    guess = int(input(f\"第 {i} 次，猜一个 1 到 100 的数：\"))\n    if guess == answer:\n        print(\"猜对了！\")\n        break\n    print(\"大了\" if guess > answer else \"小了\")\nelse:\n    print(f\"没猜到，答案是 {answer}\")\n"
 },
 {
  "lang": "python",
  "title": "成绩统计",
  "desc": "字典、排序、列表推导",
  "code": "scores = {\"小李\": 92, \"小王\": 87, \"小张\": 59, \"小赵\": 76}\n\nfor name, s in sorted(scores.items(), key=lambda x: -x[1]):\n    print(f\"{name}  {s:>3}  {'█' * (s // 5)}\")\n\nprint(\"平均分：\", round(sum(scores.values()) / len(scores), 1))\nprint(\"没及格：\", [n for n, s in scores.items() if s < 60])\n"
 }
];
